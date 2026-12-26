================
数据更新到哪一天
================

这一章回答一个具体问题：\ **"我想取最近 10 个交易日的行情"，为什么会失败？**

先看现象：

..  code-block:: python

    >>> import datetime
    >>> today = datetime.date.today().isoformat()      # '2026-12-26'
    >>> get_price(["600000.XSHG"], "2026-12-01", today)
    UserWarning: get_price: end_date=2026-12-26 超出行情覆盖（最新已收盘交易日
                 2026-12-25）...
    RpcError: XSHG query 2026-12-01..2026-12-26 is outside coverage
              2000-01-04..2026-12-25; a date this release does not reach is not
              a date with no trading

三个不同的上界
==============

"最近 10 天"之所以出错，是因为它默认了一件不成立的事：\ **今天有数据**\ 。实际上这里至少
有三个互不相同的上界。

..  list-table::
    :header-rows: 1
    :widths: 22 20 58

    *   - 上界
        - 典型位置
        - 它是什么
    *   - 日历确认到
        - **未来**\ （年底）
        - 交易所提前公布的休市安排，所以日历能排到明年
    *   - 行情覆盖到
        - 昨天 / 前天
        - 最后一个\ **已收盘并完成入库**\ 的交易日
    *   - 复权因子到
        - 可能更早
        - 除权因子需要公司行动落地才能算出来

于是就有了那个反直觉的结论：

..  admonition:: 日历上有这一天，不代表行情有这一天
    :class: important

    日历说 2027-12-31 是确认过的，行情却只到 2026-12-25。两者回答的不是同一个问题：
    日历回答"那天开不开市"，行情回答"那天的数据到没到"。

    服务端拒绝越界查询时那句话说的就是这件事——*a date this release does not reach
    is not a date with no trading*。它拒绝把"数据还没到"伪装成"那天没交易"，
    因为后者会让你悄悄少几天数据而毫无察觉。

怎么问出上界
============

..  code-block:: python

    >>> from libfinance import get_price_coverage
    >>> get_price_coverage()
    {'stock': {'XBSE': {'start': '2021-11-15', 'end': '2026-12-25',
                        'raw_end': '2026-12-25', 'adjust_cutoff': '2026-12-28'},
               'XSHE': {'start': '2000-01-04', 'end': '2026-12-25',
                        'raw_end': '2026-12-25', 'adjust_cutoff': '2026-12-28'},
               'XSHG': {'start': '2000-01-04', 'end': '2026-12-25',
                        'raw_end': '2026-12-25', 'adjust_cutoff': '2026-12-28'}},
     'index': {'XSHE': {'start': '2000-01-04', 'end': '2026-12-25', 'raw_end': '2026-12-25'},
               'XSHG': {'start': '2000-01-04', 'end': '2026-12-25', 'raw_end': '2026-12-25'}}}

先按证券类型（\ ``stock`` / ``index``\ ）分，再按交易所分；指数不复权，没有 ``adjust_cutoff``\ 。

..  list-table::
    :header-rows: 1
    :widths: 22 78

    *   - 键
        - 含义
    *   - ``start``
        - 最早有行情的日期
    *   - ``end``
        - **复权价**\ 能查到的最后一天。默认 ``adjust_type="pre"`` 要用除权因子，
          所以这里已经把 ``raw_end`` 和 ``adjust_cutoff`` 取了较小值——**直接用它
          当 end_date 就是安全的**
    *   - ``raw_end``
        - 未复权价能查到的最后一天
    *   - ``adjust_cutoff``
        - 除权因子算到哪一天

美股传 ``market="us"``\ ：

..  code-block:: python

    >>> get_price_coverage(market="us")
    {'stock': {'US': {'start': '1962-01-02', 'end': '2026-08-21',
                      'raw_end': '2026-08-21', 'adjust_cutoff': '2026-08-21'}},
     'index': {'XNYS': {'start': '1969-12-31', 'end': '2026-12-24', 'raw_end': '2026-12-24'}}}

美股的股票在 ``US`` 键下，与 A 股的上界互相独立，要分别问。

日历的覆盖另外问
================

:func:`~libfinance.get_calendar_coverage` 回答的是日历那一条：

..  code-block:: python

    >>> from libfinance import get_calendar_coverage
    >>> get_calendar_coverage()
    {'confirmed_through': Timestamp('2027-12-31 00:00:00'),
     'exchanges': ['XBSE', 'XSHE', 'XSHG'],
     'history_start': Timestamp('1990-12-01 00:00:00')}

区间的另一端也可能被夹
======================

上面说的都是区间的\ **右端**\ 。左端也可能有限制：服务端可能只允许查最近两年多的
历史，比这更早的 ``start_date`` 会被悄悄上拉到边界。

麻烦在于 ``end_date`` 如果也早于那个边界，它会\ **一起被上拉**——于是 start 和 end
撞在一起，返回一张空表。而空表看不出是"这段时间没有数据"还是"超出了可查范围"。

所以客户端在请求会被夹紧时会先给一句警告，把边界日期直接说出来。警告形如：

..  code-block:: text

    UserWarning: get_price: 可查区间的起点是 <边界日期>，比它更早的
                 start_date=<你传的> 会被服务端夹到边界（end_date 早于边界时也会
                 一起上拉，结果可能是空表）。

看到这句就把 ``start_date`` 调到边界之内。没有这句，说明你的区间没被夹。

..  note::

    不是每个部署都有这个限制。服务端没有声明区间限制时，这句警告不会出现，
    历史区间也不会被夹。

正确的写法
==========

把"最近 N 个交易日"翻译成代码，要先问上界，再往前数交易日——而不是从今天往前数
自然日：

..  code-block:: python

    from libfinance import get_price, get_price_coverage, get_n_trading_dates_until

    end = min(v["end"] for v in get_price_coverage()["stock"].values())
    sessions = get_n_trading_dates_until(end, 10)

    df = get_price(["600000.XSHG"],
                   sessions[0].strftime("%Y-%m-%d"),
                   sessions[-1].strftime("%Y-%m-%d"))

两个细节：

* 用 ``min(...)`` 是因为不同交易所的覆盖可能不一样，取最保守的那个；
* 用 :func:`~libfinance.get_n_trading_dates_until` 而不是 ``end - 10 天``——
  中间的周末和假期不算交易日。

完整的可运行版本见 :doc:`../howto/price_panel`\ 。

..  tip::

    **可迁移的判断方法**\ ：任何时候你在代码里写下"今天"或 ``datetime.now()`` 作为数据
    查询的右端点，先停一下问自己——这个数据集更新到今天了吗？多数历史数据集的答案是
    否定的。
