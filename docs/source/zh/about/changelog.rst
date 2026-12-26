========
变更记录
========

只记录会\ **改变已有代码行为**\ 的变更。

0.1.15（2026-12-26）
====================

- Python：\ **多个线程同时发起第一次调用时，只建立一个连接。**\ 此前后到的线程会拿到尚未连上的客户端并重复连接；现在它们
  等第一个线程连好后共用同一个客户端。

0.1.14（2026-12-15）
====================

- TypeScript：\ **表格与 Python、C++ 客户端同形。**\ 生成的函数按契约的 ``present`` 规则整理答复：\ ``get_price`` 的
  ``session_date`` 列改名为 ``datetime``\ ；Python 的索引列（\ ``order_book_id, datetime``\ 、\ ``order_book_id, date``\ 、
  ``order_book_id, quarter``\ ）放在最前；\ ``list_factor_libraries`` 返回 ``{columns, rows}`` 表，不再是记录列表。
  读 ``session_date`` 列的代码改读 ``datetime``\ 。\ ``client.call()`` 与 ``{format: "arrow"}`` 的字节不变，仍是服务端的原表。

0.1.12（2026-11-17）
====================

- C++：\ **表不再读取已释放的答复。**\ 从 Arrow 答复读出的表，在某列只有一个分块时（通常如此）仍指向答复的字节，答复释放后
  照读：取决于那块内存是否已被复用，数值可能错，程序也可能崩溃。所有返回表的 C++ 函数都受影响；现在表自己持有数据。
- C++：\ **大的 ``get_price`` 在多条连接上并行，**\ 与 Python 0.1.11 相同：估计超过 1 万行的查询按代码拆成最多
  ``LIBFINANCE_PARALLEL``\ （默认 8）份，在客户端连接池上并行执行后合并，结果与一次查询相同。

0.1.11（2026-11-17）
====================

- **大的 ``get_price`` 在多条连接上并行。**\ 估计超过 1 万行的查询按代码拆分，在最多 ``LIBFINANCE_PARALLEL``\ （默认 8）
  条带同一登录的连接上执行后合并，结果与一次查询相同。\ ``LIBFINANCE_PARALLEL=1`` 让所有调用只用一条连接。Python。
- **长答复不再被断开连接。**\ 答复到达期间两端客户端每 10 秒发一次 PONG；此前慢链路上服务端会在大答复传到一半时
  断开连接（"Server closed connection."），查询从头重来。Python 与 C++；与现有服务端兼容。

0.1.10（2026-11-16）
====================

- **移除 0.1.9 新增的 ``decimal`` 参数。**\ ``get_dividends`` / ``get_splits`` / ``get_allotments`` / ``get_spinoffs``
  的签名恢复为 0.1.8 的样子；金额与比例列始终是 ``float64``\ 。传 ``decimal=`` 的代码需去掉该参数。

0.1.9（2026-11-16）
===================

- **公司行动的金额与比例列默认是 ``float64``\ 。**\ ``get_dividends`` / ``get_splits`` / ``get_allotments`` /
  ``get_spinoffs`` 的 ``cash_per_share``\ 、\ ``ratio_from``\ 、\ ``subscription_price`` 等列此前在 Python 中是元素为
  ``decimal.Decimal`` 的 object 列，与 ``get_price`` 的价格相乘抛 ``TypeError``\ ，也不能向量化计算；C++ 中是 Arrow 的
  decimal 列。现在两端都给 ``float64``\ 。新参数 ``decimal=True`` 保留原来的类型（十进制精确，适合与公告逐分核对）。
  服务端与传输不变。

0.1.8（2026-11-14）
===================

- **只重试没得到服务端答复的调用。**\ Python 原先把服务端的拒绝（未知字段、超出覆盖、参数错误）当作网络错误，重发 3 次并等待
  1.2 秒；现在立即抛出 ``RpcError``\ 。C++ 的超时不再重试（服务端仍在执行那次请求）。
- **fork 之后子进程使用自己的连接。**\ 此前子进程沿用父进程的连接：两个进程会读走对方的答复，请求可能一直等到超时，
  甚至拿到对方那次查询的结果。Python 与 C++ 相同。
- C++：\ ``RpcClient`` 的多线程调用并行执行（连接池，默认最多 8 条连接），此前全部排队。构造函数
  新增带默认值的 ``timeout_seconds``\ 、\ ``max_connections``\ ：源码兼容，调用方需重新编译。建连限时 5 秒（此前 300 秒）。
- C++：\ ``LIBFINANCE_PORT`` 不是 1–65535 的数字时抛 ``std::invalid_argument``\ （此前 ``abc`` 被当作端口 0）。
- Python：按数据版本缓存的结果（\ ``all_instruments``\ 、\ ``get_price_coverage``\ ）每次返回副本；此前返回缓存对象本身，
  调用方的原地修改会改变之后每次调用的结果。并发的首次调用只向服务端查询一次。
- 交易日历：\ ``get_previous_trading_date`` / ``get_next_trading_date`` / ``get_n_trading_dates_until`` 的 ``n`` 必须是正整数
  （此前 ``n=0`` 返回当日，负数从日历另一端取值）；起止颠倒、日期为 ``None`` 时报错（此前 ``count_trading_dates`` 返回负数，
  ``get_trading_dates`` 返回空）。Python 抛 ``ValueError``\ ，C++ 抛 ``std::invalid_argument``\ 。
- ``get_price``\ ：\ ``fields`` 为空列表时报错（省略才表示全部字段）；某个代码没有任何行且不是已知证券时给出警告；
  分档限制与行情覆盖的提示改为在查询之后、结果不完整或被拒绝时才给出，正常调用不再为它们多花往返。
- ``get_instrument_industry`` / ``get_instrument_indices`` / ``get_instrument_themes``\ ：不给代码或给空列表时报错
  （此前返回空表）。
- Python：\ ``get_pit_financials_ex`` 的 ``as_of`` 接受 ``date`` / ``Timestamp``\ （此前抛 ``TypeError``\ ）；季度须形如 ``2026q1``\ ，
  ``2023q5`` 之类在发出请求前报错。
- Python：\ ``RpcClient`` 上以下划线开头的不存在属性抛 ``AttributeError``\ （此前任何属性名都变成一次远程调用）；
  答复无法解码时 ``RpcError`` 带上原因。

0.1.7（2026-11-11）
===================

- Python：\ ``get_price`` 只在 ``end_date`` 落在最近 10 天内时，才在调用前核对它是否超出行情覆盖并给出警告；更早的
  ``end_date`` 不可能超出覆盖，不再为核对多花往返。超出覆盖的请求仍由服务端拒绝并说明原因。
- Python：按数据版本缓存的参考数据（交易日历、行情覆盖等）在后台确认服务端的数据版本，不再让调用多等一个往返；
  数据切换后，最迟下一次调用就用上新版本。

0.1.4（2026-10-26）
===================

- C++：\ ``get_price`` 支持 Apache Arrow 21 及以后的版本（计算内核拆到了 ``libarrow_compute``\ ）：libfinance 链接它并注册内核。
  此前会报 ``No function registered with name: sort_indices``\ 。Arrow 20 及更早版本不变。

0.1.3（2026-10-10）
===================

..  danger::

    **返回结果不再含服务端内部标识：**\ 证券只以 ``order_book_id`` 标识（契约 3.0.0，服务端 libfinanceserver v0.1.10 起）。

    - ``get_price``\ 、\ ``all_instruments``\ 、\ ``get_ex_factor``\ 、\ ``get_index_weights`` 去掉 ``permanent_id`` 列。
    - ``get_dividends`` / ``get_splits`` / ``get_allotments`` / ``get_spinoffs`` 去掉 ``permanent_id``\ 、\ ``event_id``\ 、
      ``confirmed_by_revision``\ ；\ ``get_spinoffs`` 另去掉 ``child_permanent_id``\ （子公司仍由 ``child_symbol`` 给出）。
    - ``instruments`` 返回的 ``Instrument`` 不再有 ``permanent_id``\ 、\ ``listing_id``\ 、\ ``identity_quality`` 属性；
      C++ 删除 ``Instrument::permanent_id()``\ 。
    - 用这些列做连接或去重的代码，改用 ``order_book_id``\ ；历史上的身份由 ``as_of`` 解析。

..  danger::

    **实时行情的标的只用 order_book_id：**\ 行情网关协议升到 v4，与旧网关不兼容（dynamics 协议 v4 起）。

    - ``Quote`` 与逐笔、盘口、深度记录、订阅回执（\ ``SubRsp``\ ）、缺口通知（\ ``SequenceGap``\ ）只有 ``order_book_id``
      一个标的字段，去掉 ``instrument_id``\ 、\ ``exchange_id``\ 、\ ``instrument_type``\ ；\ ``get_last_quotes`` 的快照同样。
    - C++ 的 ``order_book_id`` 由方法 ``order_book_id()`` 改为字段 ``order_book_id``\ 。
    - 需要品种时，用 :func:`~libfinance.instruments` 查 ``type``\ 。

0.1.2（2026-10-10）
===================

不改变已有代码的行为。新增日频因子接口 ``get_factor_exposure``\ 、``list_factor_libraries``\ 、``list_factors``\ （qlib、alpha158、Barra CNE5 / CNE6），需服务端 libfinanceserver v0.1.9 及以上。

0.1.1（2026-10-05）
===================

首个发布到 PyPI 的 0.1 版本（0.1.0 只打了标签，未发布）。以下是相对 PyPI 上 0.0.6 的变化。

..  danger::

    **实时订阅按统一的 order_book_id 订阅：**\ ``QuoteApi.subscribe(instruments, exchange_id, source="")`` →
    ``subscribe(order_book_ids, *, source="")``\ （\ ``unsubscribe`` 同）。

    - ``api.subscribe(["600519"], "XSHG")`` → ``api.subscribe(["600519.XSHG"])``\ ；一次可混合交易所。
    - ``source`` 只能按关键字传：旧写法第二个位置参数会报 ``TypeError``\ ，而不是被当成源名静默订错。
    - 后缀不是网关承接的交易所、或没有后缀的代码，在发出任何请求前报 ``ValueError``\ 。
    - 订阅回执、逐笔成交 / 委托 / 盘口 / 深度记录与缺口通知都有 ``order_book_id``\ 。
    - C++ 客户端新增同样的 ``libfinance::QuoteApi`` / ``QuoteSpi``\ （\ ``libfinance/quote_api.hpp``\ ）。

..  danger::

    **行业接口按新的行业数据族重写：**\ ``get_industry`` 与 ``get_industry_mapping`` 删除。

    - 行业以 ``order_book_id``\ （\ ``801780.SW``\ 、``10.GICS``\ ）命名；``source`` 是分类体系（\ ``SW``\ 、``GICS``\ ……）。
    - ``get_industry(industry, source, date, market)`` → ``get_industry_constituents(order_book_id, as_of=None)``\ 。
    - ``get_instrument_industry(order_book_ids, date, source="sw", level=1)`` →
      ``get_instrument_industry(order_book_ids, source=None, level=None, as_of=None)``\ ：省略 ``source`` / ``level`` 即全部；
      返回长表 ``order_book_id, related_order_book_id, source, market, level``\ ，不再是 ``first_industry_code`` 宽表。
    - 新增 ``get_industry_weights(order_book_id, as_of=None)``\ ，每行带 ``methodology``\ 。
    - 行业节点列表（原 ``get_industry_mapping``\ ）随跨类型的 ``all_instruments(type=...)`` 提供。

..  danger::

    **实时订阅（``libfinance.subscribe``）改用行情网关协议 v3，与旧网关不兼容。**

    - ``QuoteApi.login(user_id, password)`` 取消：\ **不需要登录**\ ，``connect()`` 自动向服务取行情票据
      （不登录按 IP 给基础额度），到期前自动续期；``login(token)`` 只在需要自己提供票据时使用。
    - ``connect()`` 不传地址时，网关地址由服务随票据给出；也可 ``connect("host:port,host:port")``\ 。
    - 行情回调多一个参数：``on_depth_market_data(quote, envelope)``\ ，``envelope`` 是网关的定序信封
      （序号与时间戳）；旧的单参数写法会报 ``TypeError``\ 。
    - ``LoginRsp`` 去掉 ``user_level``\ ，改为回显额度（``max_subscriptions``\ 、``sub_all``\ 、``expires_at_ms`` 等）。
    - 整市场订阅不再以"配额无限"判定，而看额度里是否含整市场订阅（否则 ``error_id=8``\ ）。
    - 新增：断线后按序号补发、``on_sequence_gap``\ 、``on_stream_status``\ 、``on_rsp_reauth``\ 、``on_session_closed``\ ，
      以及逐笔成交 / 委托 / 盘口 / 深度的回调。

0.0.6
=====

..  danger::

    **``get_price`` 的 ``adjust_type`` 默认值从 ``"none"`` 变为 ``"pre"``\ ，
    ``skip_suspended`` 从 ``True`` 变为 ``False``\ 。**

    这是一次\ **静默的数值变化**\ ：不报错，但不传 ``adjust_type`` 时拿到的价格从不复权
    变成了前复权。依赖旧行为的代码请显式写 ``adjust_type="none"``\ 。

    改动的原因是此前客户端与服务端的默认值相反——同一个语义的调用，走客户端和走服务端
    会得到不同的数字，而这种不一致从文档上看不出来。

其他变更：

..  list-table::
    :header-rows: 1
    :widths: 32 68

    *   - 变更
        - 说明
    *   - :func:`~libfinance.get_price_coverage` 支持 ``market`` 参数
        - 服务端同时绑定 CN 与 US 之后，不传 ``market`` 会报
          ``AmbiguousMarketError``\ 。现在默认 ``"cn"``\ ，并支持 ``"us"``
    *   - :func:`~libfinance.get_price` 的 ``frequency`` 校验
        - 不支持的频率此前\ **返回**\ 一个异常对象而不是抛出，导致调用方在后续操作里
          拿到无关的报错。现在正确抛出 ``ValueError``
    *   - :func:`~libfinance.get_index_weights` 的参数改名
        - ``index_id`` → ``index_code``
    *   - ``get_concept_weights``\ （已移除） 的参数改名
        - ``date`` → ``as_of``\ 。旧名仍可用，但会发 ``DeprecationWarning``——
          服务端把"知识截止时间"与"数据日期"分开了，两者含义不同，
          见 :doc:`../data/point_in_time`
    *   - :func:`~libfinance.get_instrument_industry` 的默认 ``source``
        - 从 ``"010303"`` 改为 ``"sw"``\ 。前者服务端不认，用默认参数调用一直是报错的
    *   - 日历查询越界
        - 超出 release 确认范围时抛 ``CalendarCoverageError``\ ，不再静默返回一个
          变短的结果；前后推 N 个交易日推到边界外时同样报错，不再返回端点

0.0.2
=====

见上面 0.0.6 中关于 ``adjust_type`` 的说明——该变更自 0.0.2 起生效。
