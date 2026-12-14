#!/usr/bin/env python3
# -*- coding: utf-8 -*-
r"""按**服务端数据版本**缓存参考数据。

日历、instrument 全表、行业分类这类数据一天才变一次，但重查一次要几十毫秒 ——
``all_instruments`` 实测 75 ms / 14 rps，而单个登录用户的限额就是 20 rps，
**一个用户就能把服务端打满**\ 。而 ``get_price`` 每次都要 instrument 全表来分类标的。
所以客户端缓存不是优化，是这条链路能用的前提。

只按 TTL 缓存会同时犯两种错：

* 数据切了而 TTL 没到 —— 用着旧的 instrument 表，新股查不到；
* 数据没切而 TTL 到了 —— 白拉一次 75 ms 的重查询。

服务端的 ``ping`` 会返回 ``data_version``\ （current 那一版的 aggregate digest，
0.17 ms 且免限流）。缓存挂在它上面就没有窗口期：\ **变了立刻失效，没变永远命中**\ 。

``data_version`` 为 None 时（服务端还没有 current，或旧版服务端不报这个字段）退回
TTL 语义，不把 None 当成某个固定版本 —— 那样会把"未知"缓存成"没变"。

**问版本不占调用的往返**\ （stale-while-revalidate）：已经知道一个版本时，过期了也先用它答这次调用，
同时在后台再问一次；下一次调用就用上新版本。服务端在 0.2 ms 内答 ping，可用户离服务端一个往返
（实测 2026-11-11 约 185 ms），交互式使用里两次调用几乎总隔着 2 秒以上——原先这一问让大多数调用
多付一个往返。只有还不知道任何版本时（第一次）才同步等它。
"""
import copy
import os
import threading
import time
from concurrent.futures import Future

#: 向服务端问一次版本的最小间隔（秒）。ping 很便宜，但没必要每次调用都问。
_VERSION_POLL_SECONDS = 2.0
#: data_version 不可用时的退化 TTL（秒）。
_FALLBACK_TTL = 300.0

_lock = threading.Lock()
#: 同步问版本时只让一个线程去问，其余等它的答案（冷启动时 N 个线程不发 N 个 ping）。
_sync_lock = threading.Lock()
_version = None
_version_checked_at = 0.0
_refreshing = False
_caches = []


def _ask_version():
    """问服务端一次；探活失败返回 None（缓存不该让查询失败，退回 TTL 就是了）。"""
    try:
        from libfinance.client import get_client

        pong = get_client().call("ping", {}, timeout=5.0)
        return pong.get("data_version") if isinstance(pong, dict) else None
    except Exception:
        return None


def _refresh_in_background():
    global _version, _version_checked_at, _refreshing
    try:
        value = _ask_version()
        with _lock:
            _version, _version_checked_at = value, time.time()
    finally:
        with _lock:
            _refreshing = False


def note_data_version(version):
    """一个答复带来的数据版本（服务端在每个答复的 meta 里给出）：当作刚问过，下一次不必再 ping。"""
    global _version, _version_checked_at
    with _lock:
        _version, _version_checked_at = version, time.time()


def current_data_version(force=False):
    r"""服务端当前的数据版本；拿不到时返回 None。

    ``_VERSION_POLL_SECONDS`` 内直接复用。过期而手里已有一个版本时，先返回它、在后台再问一次
    （不让这次调用多等一个往返）；还没有任何版本或 ``force`` 时同步问——并发的同步询问合并成一次。
    """
    global _version, _version_checked_at, _refreshing
    now = time.time()
    with _lock:
        fresh = now - _version_checked_at < _VERSION_POLL_SECONDS
        if not force and fresh:
            return _version
        if not force and _version is not None:
            if not _refreshing:
                _refreshing = True
                threading.Thread(target=_refresh_in_background, name="libfinance-data-version",
                                 daemon=True).start()
            return _version
        asked_at = _version_checked_at
    with _sync_lock:
        with _lock:
            # 排在前面的线程已经问过了：直接用它的答案
            if _version_checked_at != asked_at and time.time() - _version_checked_at < _VERSION_POLL_SECONDS:
                return _version
        value = _ask_version()
        with _lock:
            _version, _version_checked_at = value, time.time()
        return value


def _private_copy(value):
    """缓存里的对象是所有调用者共享的：交出去的必须是副本，否则调用方的原地修改
    （df.drop(inplace=True)、加列、dict.clear()）会改掉之后每个调用者拿到的结果。"""
    if hasattr(value, "iloc") and hasattr(value, "copy"):      # pandas DataFrame / Series
        return value.copy(deep=True)
    if isinstance(value, (dict, list, set)):
        return copy.deepcopy(value)
    return value                                              # 不可变值（None、str、tuple……）


def versioned_cache(func):
    """按数据版本缓存。版本变了自动失效，版本不可用时退回 5 分钟 TTL。

    * 每次返回副本（见 _private_copy）。
    * 同一个 key 并发未命中只回源一次（single-flight）：其余线程等第一个的结果，
      冷启动时 N 个线程不会把同一个全表查询发 N 遍。
    """
    store = {}
    inflight = {}
    lock = threading.Lock()

    def wrapper(*args, **kwargs):
        key = (args, tuple(sorted(kwargs.items())))
        version = current_data_version()
        now = time.time()
        with lock:
            hit = store.get(key)
            if hit is not None:
                cached_version, cached_at, value = hit
                if version is not None and cached_version == version:
                    return _private_copy(value)
                if version is None and cached_version is None and now - cached_at < _FALLBACK_TTL:
                    return _private_copy(value)
            flight = inflight.get(key)
            owner = flight is None or flight[0] != version
            if owner:
                future = Future()
                inflight[key] = (version, future)
            else:
                future = flight[1]
        if not owner:
            return _private_copy(future.result())
        try:
            value = func(*args, **kwargs)
        except BaseException as error:
            with lock:
                if inflight.get(key, (None, None))[1] is future:
                    del inflight[key]
            future.set_exception(error)
            raise
        with lock:
            store[key] = (version, now, value)
            if inflight.get(key, (None, None))[1] is future:
                del inflight[key]
        future.set_result(value)
        return _private_copy(value)

    def clear():
        with lock:
            store.clear()

    def reset_after_fork():
        nonlocal lock, inflight
        lock = threading.Lock()   # 可能在 fork 那一刻被父进程的某个线程持有
        inflight = {}             # 父进程的回源线程不会出现在子进程里

    from functools import update_wrapper

    update_wrapper(wrapper, func)
    wrapper.clear = clear
    wrapper.reset_after_fork = reset_after_fork
    wrapper.__wrapped__ = func
    _caches.append(wrapper)
    return wrapper


def clear_all():
    """清掉全部版本化缓存。数据切换会自动失效，这个是给测试和手工排错用的。"""
    global _version, _version_checked_at
    for c in _caches:
        c.clear()
    with _lock:
        _version, _version_checked_at = None, 0.0


def _reset_after_fork():
    """os.fork() 之后子进程里只有发起 fork 的那个线程：父进程线程持有的锁永远不会释放，
    "后台刷新进行中" 也永远不会结束。缓存的数据本身可以继承。"""
    global _lock, _sync_lock, _refreshing
    _lock = threading.Lock()
    _sync_lock = threading.Lock()
    _refreshing = False
    for c in _caches:
        c.reset_after_fork()


if hasattr(os, "register_at_fork"):
    os.register_at_fork(after_in_child=_reset_after_fork)


# ---------------------------------------------------------------------------
# 分档限制：让它可见，而不是表现为一张空表
# ---------------------------------------------------------------------------
@versioned_cache
def _described():
    from libfinance.client import get_client

    return get_client().call("describe_capabilities", {}, timeout=10.0)


def limits_for(api_name):
    r"""当前账号在某个接口上的分档限制；拿不到时返回 {}。

    未登录时服务端会把 ``get_price`` 的 start_date 夹到"今天往前 2 年 3 个月"，
    而且 end_date 早于边界时也一起上拉 —— 于是 start==end，返回一张\ **空表**\ 。
    从调用方看，"这只股票没交易"、"数据没有"、"我的档位不够"长得一模一样。

    限制本来就在 describe_capabilities 里报着，客户端只是没读。
    """
    try:
        described = _described()
        for item in described.get("capabilities", ()):
            if item.get("api") == api_name or item.get("name") == api_name:
                return item.get("limits") or {}
    except Exception:
        pass
    return {}


def warn_if_clamped(api_name, start_date):
    """请求会被分档限制夹紧时给一句警告。返回边界日期，没有限制则返回 None。"""
    import warnings

    window = (limits_for(api_name) or {}).get("clamp_date_window")
    if not window or not start_date:
        return None
    try:
        import datetime

        from dateutil.relativedelta import relativedelta

        boundary = (datetime.datetime.today() - relativedelta(
            years=window.get("years", 0), months=window.get("months", 0),
            days=window.get("days", 0))).strftime("%Y-%m-%d")
    except Exception:
        return None
    if str(start_date) >= boundary:
        return None
    warnings.warn(
        "{}: 可查区间的起点是 {}，比它更早的 start_date={} 会被服务端夹到边界"
        "（end_date 早于边界时也会一起上拉，结果可能是空表）。"
        .format(api_name, boundary, start_date),
        stacklevel=3,
    )
    return boundary


def warn_if_truncated(api_name, count):
    """当前权限一次只查前 max_count 个代码时给一句警告（服务端截断，不报错）。返回上限，没有限制则返回 None。"""
    import warnings

    limit = (limits_for(api_name) or {}).get("clamp_instrument_count") or {}
    max_count = limit.get("max_count")
    if not isinstance(max_count, int) or max_count <= 0 or count <= max_count:
        return None
    warnings.warn(
        "{}: 当前权限一次最多 {} 个代码，传入的 {} 个只有前 {} 个会被查询；请分批调用。"
        .format(api_name, max_count, count, max_count),
        stacklevel=3,
    )
    return max_count
