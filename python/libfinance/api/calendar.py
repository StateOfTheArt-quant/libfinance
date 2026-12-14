#!/usr/bin/env python3
# -*- coding: utf-8 -*-
r"""交易日历。

每个函数都是服务端的同名函数：区间切片、前后推 n 个交易日、是否交易日、区间计数都在服务端算，
所有语言的客户端与 HTTP 调用拿到同一个答案。本模块只把答案换成 pandas 的类型
（日期列表 → ``DatetimeIndex``\ ，单个日期 → ``Timestamp``\ ）。

**超出确认范围的查询会报错。** release 有一个 ``confirmed_through``——没人发布过的日子，
任何据此推出的答案都是猜的。服务端宁可抛 :class:`CalendarCoverageError`\ ，也不把"查询超出
确认范围"悄悄变成"那几天没有交易"。

``market`` 默认 ``"cn"``\ ，要美股传 ``market="us"``\ 。
"""
import json

import pandas as pd

from libfinance.client import CalendarCoverageError, get_client  # noqa: F401  (CalendarCoverageError: re-exported)
from libfinance.utils.cache import versioned_cache
from libfinance.utils.decorators import export_as_api
from libfinance.utils.utils import to_date_str

DEFAULT_MARKET = "cn"


def _day(value):
    # None 是调用错误（日期必填），交给服务端说清楚是哪个参数；其余统一成 YYYY-MM-DD
    return None if value is None else to_date_str(value)


def _n(n):
    """numpy 的整数也是整数；其余（float、bool、None）原样交给服务端，由它说清楚为什么不行。"""
    if isinstance(n, bool) or not hasattr(n, "__index__"):
        return n
    return int(n)


def _dates(answer):
    """datetime_index 的答复（JSON 文本或列表）-> DatetimeIndex。"""
    if isinstance(answer, str):
        answer = json.loads(answer)
    return pd.DatetimeIndex(pd.to_datetime(list(answer or [])))


def _timestamp(answer):
    return pd.Timestamp(answer)


@versioned_cache
def _all_dates(market):
    return _dates(get_client().call("get_all_trading_dates", {"market": market}))


@export_as_api
def get_all_trading_dates(market=DEFAULT_MARKET):
    r"""获取全部交易日。

    :param market: 市场，cn（默认）或 us
    :returns: pandas.DatetimeIndex，当前日历内全部交易日。
    """
    return _all_dates(market)


@versioned_cache
def _coverage(market):
    return get_client().call("get_calendar_coverage", {"market": market})


@export_as_api
def get_calendar_coverage(market=DEFAULT_MARKET):
    r"""获取日历的权威区间——本 release 确认到哪一天。

    :param market: 市场，cn（默认）或 us
    :returns: dict，history_start（历史起点）与 confirmed_through（确认上界）为 pandas.Timestamp，
        exchanges 为日历覆盖的交易所。
    """
    window = dict(_coverage(market))
    for key in ("history_start", "confirmed_through"):
        window[key] = _timestamp(window[key])
    return window


@export_as_api
def get_trading_dates(start_date, end_date, market=DEFAULT_MARKET):
    r"""获取某个区间的交易日期

    :param start_date: 开始日期
    :param end_date: 结束日期
    :param market: 市场，cn（默认）或 us
    :returns: pandas.DatetimeIndex，包含起止日期之间的交易日（含两端）。
    """
    return _dates(get_client().call("get_trading_dates", {
        "start_date": _day(start_date), "end_date": _day(end_date), "market": market}))


@export_as_api
def get_previous_trading_date(date, n=1, market=DEFAULT_MARKET):
    r"""获取指定日期之前的第 n 个交易日

    :param date: 指定日期
    :param n: 第 n 个交易日
    :param market: 市场，cn（默认）或 us
    :returns: pandas.Timestamp，严格早于输入日期的第 n 个交易日。
    """
    return _timestamp(get_client().call("get_previous_trading_date", {"date": _day(date), "n": _n(n), "market": market}))


@export_as_api
def get_next_trading_date(date, n=1, market=DEFAULT_MARKET):
    r"""获取指定日期之后的第 n 个交易日

    :param date: 指定日期
    :param n: 第 n 个交易日
    :param market: 市场，cn（默认）或 us
    :returns: pandas.Timestamp，严格晚于输入日期的第 n 个交易日。
    """
    return _timestamp(get_client().call("get_next_trading_date", {"date": _day(date), "n": _n(n), "market": market}))


@export_as_api
def is_trading_date(date, market=DEFAULT_MARKET):
    r"""判断指定日期是否为交易日

    :param date: 指定日期
    :param market: 市场，cn（默认）或 us
    :returns: bool，交易日为 True，非交易日为 False；超出日历范围会报错。
    """
    return bool(get_client().call("is_trading_date", {"date": _day(date), "market": market}))


@export_as_api
def get_n_trading_dates_until(date, n, market=DEFAULT_MARKET):
    r"""获取截至指定日期（含）的最后 n 个交易日

    :param date: 指定日期
    :param n: 交易日个数
    :param market: 市场，cn（默认）或 us
    :returns: pandas.DatetimeIndex，截至该日的最近 n 个交易日；历史不足 n 个时返回已有日期。
    """
    return _dates(get_client().call("get_n_trading_dates_until", {"date": _day(date), "n": _n(n), "market": market}))


@export_as_api
def count_trading_dates(start_date, end_date, market=DEFAULT_MARKET):
    r"""统计区间内的交易日数量

    :param start_date: 开始日期
    :param end_date: 结束日期
    :param market: 市场，cn（默认）或 us
    :returns: int，区间内的交易日数量（含两端）。
    """
    return int(get_client().call("count_trading_dates", {
        "start_date": _day(start_date), "end_date": _day(end_date), "market": market}))
