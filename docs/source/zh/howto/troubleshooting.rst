========
问题排查
========

按\ **症状**\ 编排：你看到什么现象，就从哪一行开始。

拿到空表
========

空表最麻烦，因为它不告诉你原因。按可能性从高到低排查：

..  list-table::
    :header-rows: 1
    :widths: 30 34 36

    *   - 可能原因
        - 怎么确认
        - 怎么修
    *   - 主题（或行业、指数）代码不存在
        - :func:`~libfinance.get_theme_constituents` 等返回 ``None``
        - 从 :func:`~libfinance.all_instruments`\ （\ ``type="theme"`` 等）里取代码，别写死
    *   - 区间内该股票没有交易
        - 用 :func:`~libfinance.instruments` 查 ``listed_date`` /
          ``de_listed_date``
        - 换一个区间
    *   - 超出了可查的历史区间
        - 看有没有"可查区间起点是…"的警告
        - 把 ``start_date`` 调到警告给出的边界之内，见 :doc:`../data/freshness`
    *   - 这个市场没有这类数据
        - 换成明确支持的市场试一次
        - 见 :doc:`us_market` 的可用性表

..  tip::

    **空表 vs 报错**\ ：这套接口尽量让"数据没有"报错、让"确实没有事件"返回空表。
    所以拿到空表时，先倾向于认为"查询本身是成功的，只是这段区间真的没有内容"。

数字和预期对不上
================

..  list-table::
    :header-rows: 1
    :widths: 32 68

    *   - 现象
        - 原因
    *   - 收盘价比行情软件低一截
        - 默认是\ **前复权**\ 价。要真实成交价传 ``adjust_type="none"``\ ，
          见 :doc:`../data/price`
    *   - 成交量和行情软件对不上
        - 成交量也参与复权。用 ``adjust_type="none"`` 对照
    *   - ``close * volume`` 不等于成交额
        - 直接用 ``turnover`` 列
    *   - 某天"暴跌"但查不到消息
        - 查一下那天是不是除权日：\ :func:`~libfinance.get_dividends`\ ，
          见 :doc:`../data/corporate_actions`
    *   - 回测收益率高得离谱
        - 先怀疑前视偏差：财务数据有没有传 ``as_of``\ ，股票池有没有传 ``as_of``\ ，
          见 :doc:`pit_backtest`
    *   - 财务数字和年报原文不一致
        - 可能取到了修订版。看 ``info_date`` 和 ``if_adjusted``

常见报错怎么读
==============

..  list-table::
    :header-rows: 1
    :widths: 42 58

    *   - 报错
        - 含义与处理
    *   - ``Client auto-connect to ... failed`` / ``ConnectionError``
        - 连不上数据服务。先确认网络可达，再联系服务管理员——服务地址是部署时配好的，
          不需要你在代码里指定
    *   - ``... is outside coverage ...; a date this release does not reach is
          not a date with no trading``
        - ``end_date`` 超出了行情覆盖。用
          :func:`~libfinance.get_price_coverage` 查上界，见 :doc:`../data/freshness`
    *   - ``CalendarCoverageError: ... 超出 release 确认范围``
        - 问到了日历还没确认的日期。用
          :func:`~libfinance.get_calendar_coverage` 查区间
    *   - ``order_book_ids: at least one valid instrument expected``
        - 传入的代码一个都没解析出来。往上看有没有
          "invalid order_book_id" 警告，多半是代码拼写或后缀问题
    *   - ``frequency='5d' is not published; only ['1d']``
        - 目前只有日频。用 ``frequency="1d"``
    *   - ``has N corporate action(s) with no factor in this release``
        - 后复权跨过了无法定价的历史事件。报错里给了安全的起始日期，按它重取
    *   - ``get_price: 这些证券在所列日期有公司行动或原因不明的除权，但没有可靠的复权因子``
        - 警告，不是报错：当天按不调整处理，跨过该日的复权价格与成交量不可靠。
          改取该日之后的区间，或用 ``adjust_type="none"`` 取原始价格。0.1.13 之前的客户端不显示它
    *   - ``命名空间 'xxx' 没有 market='us' 的 provider``
        - 这个接口在该市场没有数据，见 :doc:`us_market`
    *   - ``AmbiguousMarketError: ... 绑定了多个市场``
        - 需要显式传 ``market=``
    *   - ``RpcError(code=1401): 今日流量已用尽``
        - 服务端按\ **响应字节数**\ 计当日额度，不是按调用次数——拉一次全市场证券表
          比查一只票十天贵几百倍。报错里会写明已用量、上限和重置时间。等重置，或者
          缩小查询范围（少取几只、短一点的区间、用 ``fields`` 只要需要的列）
    *   - ``RpcError(code=2001): '600000' is not <code>.<namespace>``
        - 代码少了后缀。应为 ``"600000.XSHG"``
    *   - ``RpcError(code=1401): 本次请求约 …，超过今日剩余额度``
        - ``get_price`` 与 ``get_factor_exposure`` 在调用前估算应答大小；这次请求比今天剩下的额度还大，
          所以没有执行、也没有计费。按消息里的估算缩小请求，分几次取
    *   - ``RpcError(code=1401): 单次请求的应答约 …，超过单次上限``
        - 一次请求的应答超过 512 MB（按内存中的表计）。减少代码、缩短区间或减少字段 / 因子，分几次取
    *   - ``RpcError(code=1201)`` / ``(code=1202)``
        - 服务端拒绝了这次调用的权限，联系服务管理员
    *   - ``Array type doesn't match type of values set``
        - 服务端内部错误。多数出现在对不支持的市场调财务接口时

返回了 ``None``
===============

..  list-table::
    :header-rows: 1
    :widths: 40 60

    *   - 场景
        - 原因
    *   - ``instruments(已退市代码)`` 返回 ``None``
        - 按今天的证券表查不到。传 ``as_of=`` 按历史日期查，
          见 :doc:`../data/instruments`
    *   - ``get_last_quotes`` 的值是 ``None``
        - 当前没有可用快照（非交易时段，或未接实时源）

订阅收不到行情
==============

..  list-table::
    :header-rows: 1
    :widths: 36 64

    *   - 检查
        - 说明
    *   - 订阅写在 ``on_rsp_login`` 里了吗
        - 写在别处的话，断线重连后订阅会丢失，且\ **没有任何报错**
    *   - ``on_rsp_subscribe`` 的 ``error_id``
        - 4 无可用源、5 路由冲突、6 订阅数达上限、7 市场不在授权内、8 无整市场授权
    *   - 代码带后缀了吗
        - ``subscribe()`` 要不带后缀的代码，交易所单独传
    *   - 回调里有没有阻塞操作
        - 回调在接收线程里跑，重活会卡住整条流

见 :doc:`subscribe`\ 。

还是没解决
==========

把下面这些信息一起带上，比只说"取不到数据"有用得多：

..  code-block:: python

    import libfinance
    from libfinance import get_calendar_coverage, get_price_coverage

    print("版本:", libfinance.__version__)
    print("日历覆盖:", get_calendar_coverage())
    print("行情覆盖:", get_price_coverage())
    # 再贴上你的完整调用与完整报错（含警告）
