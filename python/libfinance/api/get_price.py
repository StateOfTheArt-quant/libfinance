#!/usr/bin/env python3
# -*- coding: utf-8 -*-
r"""日线行情：股票与指数在同一个 daybar 聚合包后面。

``get_price`` 与 ``get_price_coverage`` 是服务端的同名函数：参数检查、按代码与日期排序、"不是已知代码"
与"超出行情覆盖"的说明（作为警告给出）都在服务端，所有语言的客户端与 HTTP 调用拿到同一个答案。
本模块只把大查询按代码分到几条连接上并行，再把扁平表还原成 ``(order_book_id, datetime)`` 索引。
"""
import datetime
from typing import List, Optional, Union

import pandas as pd

from libfinance import client as _client_module
from libfinance.client import RpcClient, get_client
from libfinance.utils.cache import versioned_cache
from libfinance.utils.decorators import export_as_api
from libfinance.utils.utils import to_date_str
from libfinance.utils.validators import ensure_list_of_string

#: 一个连接上一份答复的目标行数。跨境链路上每个连接前 1–2 MB 很快、之后降到 50–80 KB/s（PERF-03，
#: 2026-11-17 实测）；日线压缩后约 45 B/行，1 万行约 0.45 MB，落在快的那一段里（2 万行一份、4 条连接时 80 s，
#: 1 万行、8 条 33–43 s，一条连接 180–240 s）。估计更大的查询按代码
#: 切成几份，分别走 client.PARALLEL_CONNECTIONS 条连接，结果合并后与一次查询相同（_to_panel 会排序）。
_ROWS_PER_PART = 10000


@versioned_cache
def _coverage(market):
    return get_client().call("get_price_coverage", {"market": market})


@export_as_api
def get_price_coverage(market: str = "cn") -> dict:
    r"""日线行情的覆盖区间，按证券类型与场所给出：\ ``{"stock": {"XSHG": {...}}, "index": {...}}``\ 。

    :param market: 市场，\ ``"cn"``\ （默认）或 ``"us"``

    **与交易日历的覆盖不是一回事**\ ：日历是提前发布的，而行情只到最后一个已收盘交易日。

    每个场所给出：

    ==============  ==========================================================
    键              含义
    ==============  ==========================================================
    start           最早有行情的日期
    end             能查到的最后一天。股票取复权价的上界：默认 ``adjust_type="pre"``
                    要用除权因子，它的 cutoff 早于行情时取两者的较小值；指数不复权，
                    即 ``raw_end``
    raw_end         未复权价能查到的最后一天
    adjust_cutoff   除权因子的 cutoff（只有股票有）
    ==============  ==========================================================

    :raises RpcError: 服务端没有给出该市场的任何覆盖信息时抛出。\ **不返回空字典**
        —— 否则"查不到覆盖信息"和"这个市场没有行情"在调用方看来一模一样。
    :returns: dict，``{类型: {场所: {start, end, raw_end[, adjust_cutoff]}}}``\ 。
    """
    return _coverage(market)


@export_as_api
def get_price(
    order_book_ids: Union[str, List[str]],
    start_date,
    end_date,
    frequency: str = "1d",
    fields: Optional[Union[str, List[str]]] = None,
    skip_suspended: bool = False,
    include_now: bool = True,
    adjust_type: str = "pre",
    adjust_orig: Optional[datetime.date] = None,
) -> pd.DataFrame:
    r"""获取股票与指数的日线。

    :param order_book_ids: 单个代码或代码列表，股票与指数可以混在一批里，如
        ``["600000.XSHG", "000300.XSHG", "AAPL.US"]``\ 。代码按 ``end_date`` 当日解析。
    :param start_date: 开始日期，必填
    :param end_date: 结束日期，必填；应落在行情覆盖范围内（\ :func:`get_price_coverage`\ ）
    :param frequency: 只发布日频 ``"1d"``
    :param fields: 返回字段，省略取全部：\ ``open, high, low, close, volume, turnover, limit_up, limit_down``\ 。
        字段由服务端核对。
    :param skip_suspended: 是否去掉无成交的日子（成交量为 0），默认 False。只发布收盘点位、没有成交量
        的指数日不算停牌。
    :param include_now: 对日线没有影响，保留以兼容常见的 ``get_price`` 签名
    :param adjust_type: 股票的复权方式：\ ``"pre"`` 前复权（默认）、\ ``"post"`` 后复权或 ``"none"`` 原始价；
        指数原样返回
    :param adjust_orig: 前复权的基准日；省略时为 ``end_date``\ ：价格换算到查询区间最后一天的口径，
        区间之后的除权不影响结果（point-in-time）
    :returns: 以 ``(order_book_id, datetime)`` 为索引的 DataFrame，列为所选字段。

    复权规则：成交量随复权反向缩放，成交额 ``turnover`` 不受复权影响。
    """
    ids = ensure_list_of_string(order_book_ids, "order_book_ids")
    if fields is not None:
        fields = ensure_list_of_string(fields, "fields")
    args = dict(start_date=_day(start_date), end_date=_day(end_date), frequency=frequency, fields=fields,
                skip_suspended=skip_suspended, include_now=include_now, adjust_type=adjust_type,
                adjust_orig=_day(adjust_orig))
    return _to_panel(_fetch(list(dict.fromkeys(ids)), args))


def _day(value):
    return None if value is None else to_date_str(value)


def _parts(ids, start_date, end_date):
    """按估计行数（代码数 × 区间内的工作日）把代码切成几份；小查询不切。"""
    limit = _client_module.PARALLEL_CONNECTIONS
    days = max(1, len(pd.bdate_range(start_date, end_date)))
    wanted = -(-len(ids) * days // _ROWS_PER_PART)
    count = max(1, min(limit, wanted, len(ids)))
    size = -(-len(ids) // count)
    return [ids[start:start + size] for start in range(0, len(ids), size)]


def _fetch(ids, args):
    client = get_client()
    if not ids or not args["start_date"] or not args["end_date"] or args["start_date"] > args["end_date"]:
        return client.get_price(order_book_ids=ids, **args)   # the server says what is wrong with it
    parts = _parts(ids, args["start_date"], args["end_date"])
    if len(parts) == 1 or not isinstance(client, RpcClient):
        return client.get_price(order_book_ids=ids, **args)
    frames = client.map_calls("get_price", [dict(args, order_book_ids=part) for part in parts])
    if not all(isinstance(frame, pd.DataFrame) for frame in frames):
        return client.get_price(order_book_ids=ids, **args)   # 不是表的答复无从合并：按一次查询的结果给
    return pd.concat(frames, ignore_index=True)


def _to_panel(frame):
    r"""daybar 的扁平表（\ ``order_book_id, session_date, 字段...``\ ）还原成
    ``(order_book_id, datetime)`` 索引。不认识的形状原样返回，让调用方看见真实的列。"""
    if not isinstance(frame, pd.DataFrame) or not {"order_book_id", "session_date"} <= set(frame.columns):
        return frame
    frame = frame.copy()
    frame["datetime"] = pd.to_datetime(frame["session_date"])
    frame = frame.drop(columns=["session_date"])
    return frame.set_index(["order_book_id", "datetime"]).sort_index()
