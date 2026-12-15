========================================
HTTP 与 WebSocket 接口
========================================

不装 libfinance 的调用方，如浏览器、JS/TS、Go、R、curl、AI agent，可以直接走 HTTP 查数据、走 WebSocket 收实时行情。

* **同一个服务**：HTTP 是 libfinance 服务端的第二个入口，与 Python / C++ 客户端走的 TCP 协议共用同一组函数、
  同一套档位限制、额度与封禁。同一个 IP 走两个入口，共用一份每日额度。
* **不登录**：额度按调用方 IP 计（IPv6 按 /64 合并），所有人都是匿名档。
* **函数清单是生成的**：\ ``contract/openapi.json``\ （OpenAPI 3.1）由 ``contract/openapi.py`` 从
  ``contract/contract.json`` 生成，列出每个函数的参数、类型、必填项和返回格式。可以导入 Swagger UI、Postman，
  或用来生成其它语言的客户端。
* **TypeScript SDK**：仓库的 ``ts/``\ （\ ``@stateoftheart-quant/libfinance``\ ），见文末。

..  list-table::
    :header-rows: 1
    :widths: 20 40 40

    *   - 入口
        - 地址
        - 用途
    *   - HTTPS
        - ``https://libfinance.tech:8443``
        - 数据函数：\ ``POST /v1/<函数名>``
    *   - WebSocket
        - ``wss://libfinance.tech:9443/``
        - 实时行情（先用 HTTP 取票据）

..  note::

    目前用的是\ **自签证书**\ ，客户端要信任服务方提供的 ``selfsigned-ca.pem`` 才能连上（见\ `自签证书`_\ ）。
    这时浏览器网页里的 ``fetch`` / ``WebSocket`` 连不上；要给网页用时，服务方会换成公开可信的证书，接口不变。


请求
========================================

..  code-block:: bash

    curl -X POST https://libfinance.tech:8443/v1/get_price \
         -H 'Content-Type: application/json' \
         -d '{"order_book_ids": "600519.XSHG", "start_date": "2026-12-01", "end_date": "2026-12-05"}'

* ``POST /v1/<函数名>``\ ，请求体是参数的 JSON 对象，键是参数名；没有参数时可以发 ``{}`` 或空体。
  必须带 ``Content-Type: application/json``\ ，否则 415。
* 日期写成 ISO 日：\ ``"2026-12-01"``\ 。\ ``order_book_ids`` 可以是一个字符串，也可以是字符串列表。
* 省略的参数取服务端默认值（OpenAPI 里的 ``default``\ ）。
* ``GET /healthz`` 返回 ``ok``\ ，用于探活，不经过任何函数，也不计额度。

**HTTP 上的函数就是 Python / C++ / TypeScript 客户端的函数。**\ 每个公开函数（\ ``get_trading_dates``\ 、
``is_trading_date``\ 、\ ``get_price``\ ……）都是服务端的同名函数：参数检查、组合、行序、数值类型与说明都在服务端，
客户端只做语言上的呈现（契约 ``functions[].present``\ ：例如 ``get_price`` 的 ``session_date`` 列在客户端叫
``datetime``\ ）。HTTP 调用方拿到的是呈现之前的表。完整清单见 ``contract/openapi.json``\ ，常用的有：

..  list-table::
    :header-rows: 1
    :widths: 32 68

    *   - 函数
        - 用途
    *   - ``ping``
        - 服务版本、数据版本 ``data_version``\ ，以及 ``caller``\ ：你被计额度的主体（如 ``ip:1.2.3.4``\ ）
    *   - ``describe_capabilities``
        - 每个能力的参数、必填项、说明，以及你这一档的限制（如 ``clamp_date_window``\ ）
    *   - ``get_trading_calendar``
        - 全部交易日（\ ``market`` 必填：\ ``cn`` / ``us``\ ）
    *   - ``all_instruments`` / ``instruments``
        - 证券目录 / 按代码解析证券
    *   - ``get_price``
        - 日线行情
    *   - ``get_factor_exposure``
        - 因子暴露
    *   - ``get_last_quotes``
        - 最新快照
    *   - ``issue_quote_ticket``
        - 签发实时行情票据（WebSocket 用）


响应格式
========================================

按函数的返回类型：

..  list-table::
    :header-rows: 1
    :widths: 20 80

    *   - 返回类型
        - HTTP 应答
    *   - 表格
        - 默认 JSON ``{"columns": [...], "rows": [[...], ...]}``\ ，每行一个数组，按列序；也可以按 ``Accept`` 要 Arrow（下表）
    *   - 日期列表
        - JSON 数组，ISO 时间：\ ``["1990-12-19T00:00:00", ...]``
    *   - 其它
        - JSON 值（对象、数组、数字……），结构见 OpenAPI 里各函数的说明

表格按 ``Accept`` 选择格式：

..  list-table::
    :header-rows: 1
    :widths: 46 54

    *   - Accept
        - 得到
    *   - ``application/json``\ 、\ ``*/*`` 或不带
        - JSON ``{columns, rows}``\ ，最多 100 000 行，超过回 413，请改用 Arrow
    *   - ``application/vnd.apache.arrow.stream;codec=zstd``
        - 服务端缓存里那份 zstd 压缩的 Arrow IPC，原样发出，最快。pyarrow、Arrow C++ / Go 能直接读
    *   - ``application/vnd.apache.arrow.stream``
        - 无 body 压缩的 Arrow IPC，apache-arrow JS（\ ``tableFromIPC``\ ）能读；
          带 ``Accept-Encoding: zstd`` 或 ``gzip`` 时整体再压缩一次

``Accept`` 里没有以上任何一种时回 406。数据量大时用 Arrow：JSON 的字节数和解析时间都是 Arrow 的数倍。

..  code-block:: python

    import pyarrow as pa, requests
    r = requests.post("https://libfinance.tech:8443/v1/get_price",
                      json={"order_book_ids": ["600519.XSHG"], "start_date": "2026-01-01", "end_date": "2026-12-05"},
                      headers={"Accept": "application/vnd.apache.arrow.stream;codec=zstd"},
                      verify="selfsigned-ca.pem")
    table = pa.ipc.open_stream(r.content).read_all()

..  warning::

    **JavaScript 的 64 位整数。**\ ``get_last_quotes`` 的 ``data_time`` 等纳秒时间戳超过 2\ :sup:`53`\ ，
    ``JSON.parse`` 会丢掉末几位精度。需要精确值时请用 Arrow 格式的接口，或只取到毫秒。
    WebSocket 的行情消息已经把这类字段写成字符串，不受影响。


状态码与错误
========================================

成功是 200。失败时响应体是 JSON：

..  code-block:: json

    {"code": 2001, "kind": "CapabilityArgumentError", "message": "daybar.get_price: 缺少必填参数 ['start_date', 'end_date']"}

``code`` 与 TCP 协议的错误码相同；\ ``kind`` 是错误类别；429 和 413 另带 ``reason``\ 。

..  list-table::
    :header-rows: 1
    :widths: 12 50 38

    *   - 状态码
        - 含义
        - 处理
    *   - 400
        - 参数错误：缺少必填参数、类型不对、日期非法等
        - 按 ``message`` 修改参数，不要重试
    *   - 403
        - 档位不够，或该 IP 已被封禁
        - 不要重试
    *   - 404
        - 没有这个函数
        - 检查函数名
    *   - 406
        - ``Accept`` 里没有服务端能给的格式
        - 见上节
    *   - 413
        - 请求体过大；或应答超过单次上限（\ ``reason: response_too_large``\ ）；或 JSON 超过 100 000 行
        - 缩小范围，或改用 Arrow
    *   - 415
        - 请求体不是 JSON
        - 加 ``Content-Type: application/json``
    *   - 429
        - ``reason: rps``\ ：请求太快；\ ``reason: daily_bytes``\ ：今日额度用尽
        - 按 ``Retry-After``\ （秒）等待。\ ``daily_bytes`` 要到次日 00:00（北京时间）才恢复
    *   - 503
        - 能力暂不可用（数据未就绪、没接实时行情等）
        - 稍后重试
    *   - 500
        - 服务端内部错误
        - 请反馈


额度与限制
========================================

匿名调用方（所有 HTTP 调用方）按 IP 计：

..  list-table::
    :header-rows: 1
    :widths: 30 70

    *   - 限制
        - 值
    *   - 请求速率
        - 每秒 25 次，允许 200 次的突发。\ ``ping``\ 、\ ``describe_capabilities`` 不受限
    *   - 每日字节额度
        - 250 MB，按北京时间自然日重置。\ ``ping`` 不计
    *   - 单次应答上限
        - 512 MB（\ ``get_price``\ 、\ ``get_factor_exposure`` 在调用前按估算拒绝）
    *   - 档位裁剪
        - 部分函数的日期窗口按档位收窄，见 ``describe_capabilities`` 的 ``limits``

* **字节额度按服务端 Arrow（zstd）的字节数计，与你选择的格式无关。**\ 要 JSON 不会多扣额度，要 Arrow 也不会少扣。
* 每次成功应答都带 ``X-Quota-Used-Bytes``\ （今日已用）和 ``X-Quota-Limit-Bytes``\ （今日上限）。
* 档位限制改写了参数时（如把 ``start_date`` 往后挪），应答带 ``X-Libfinance-Clamped``\ ，例如
  ``clamp_date_window start_date=2025-12-11``\ ，说明返回的数据比请求的范围小。
* ``X-Libfinance-Notice`` 是服务端对这次答复的说明（档位限制的文字说明、不认识的代码、\ ``end_date`` 超出覆盖），
  一条一个头，UTF-8 百分号编码（用 ``decodeURIComponent`` 解开）。Python 与 C++ 客户端把同样的文字作为警告给出，
  TypeScript 客户端放在结果的 ``notices`` 里。
* ``X-Libfinance-Data-Version`` 是答复所用的数据版本，可以按它做缓存。
* 每个函数的参数检查、行序与数值类型都在服务端：同样的参数，HTTP、Python、C++、TypeScript 拿到同一张表、
  同一个错误、同样的说明。
* 封禁对 HTTP 和 WebSocket 同时生效。

**CORS**\ ：任何网页都可以调用（\ ``Access-Control-Allow-Origin`` 回显请求的 Origin），响应头全部对脚本可见。
接口匿名、不用 cookie，额度按 IP 计，与调用来自哪个页面无关。


实时行情（WebSocket）
========================================

流程：

1. ``POST /v1/issue_quote_ticket``\ （空体）取票据。按 IP 签发最低一档的 grant，响应如：

   ..  code-block:: json

       {"token": "v4.public....", "expires_at": 1797244023, "jti": "...",
        "grant": {"markets": ["XSHG", "XSHE"], "max_conns": 2, "max_msgs_per_sec": 200,
                  "max_subscriptions": 5, "sub_all": false}}

2. 连 ``wss://libfinance.tech:9443/``\ ，子协议 ``dyn1.json``\ 。\ **连上后第一条消息发票据**\ ，不要放进 URL：

   ..  code-block:: json

       {"op": "login", "ticket": "v4.public....", "client_id": "web"}

3. 登录回执 ``error_id`` 为 0 后订阅：\ ``{"op": "subscribe", "order_book_ids": ["600519.XSHG"]}``\ 。
   行情以 ``{"op": "records", "records": [...]}`` 推送，每条带 ``stream_id``\ 、\ ``seq`` 和 ``data``\ 。
4. 收到 ``session_expiring`` 时取新票据，发 ``{"op": "reauth", "ticket": ...}``\ ，连接不断。
5. 断线重连后，若登录回执的 ``sequence_epoch_ns`` 没变，依次发 ``resume``\ （各 ``stream_id`` 的最后 ``seq``\ ）、
   ``subscribe``\ 、\ ``resume_start``\ ，网关补发断线期间的记录；变了就直接重新订阅。

登录被拒的错误码：

..  list-table::
    :header-rows: 1
    :widths: 12 30 58

    *   - error_id
        - 含义
        - 处理
    *   - 21
        - 票据过期
        - 取新票据重连
    *   - 22
        - 票据的签名密钥未知（服务端换了密钥）
        - 取新票据重连
    *   - 23
        - 票据已吊销（如该 IP 被封禁）
        - 不要重试
    *   - 24
        - 连接数超过 ``max_conns``
        - 不要重试，先关掉别的连接

网关每 5 秒发一次 WebSocket ping，浏览器会自动回 pong；15 秒没有任何往来就断开。
完整协议（全部消息、二进制子协议 ``dyn1``\ 、性能数据）见 dynamics 仓库的 ``docs/websocket.md``\ 。


TypeScript SDK
========================================

``ts/`` 目录是 ``@stateoftheart-quant/libfinance``\ ：零运行时依赖，浏览器与 Node（≥ 18；WebSocket 需 ≥ 22 或传入 ``ws`` 包）通用。
每个服务端函数一个带类型的方法，由 ``contract/openapi.json`` 生成；\ ``QuoteStream`` 实现上面的行情流程：
登录、续期、断线重连与按 ``seq`` 续传、按错误码决定是否重试。

..  code-block:: typescript

    import { get_price, QuoteStream, rowsToObjects } from "@stateoftheart-quant/libfinance";

    const bars = await get_price({ order_book_ids: "600519.XSHG", start_date: "2026-12-01", end_date: "2026-12-05" });
    console.log(rowsToObjects(bars.data), bars.quota);   // [{order_book_id, datetime, open, ...}], {usedBytes, limitBytes}

    const stream = new QuoteStream({
      subscribe: ["600519.XSHG"],
      onRecords: (records) => records.forEach((r) => console.log(r.order_book_id, r.data.last_price)),
    });
    stream.start();

和 Python 一样，不用先建客户端：第一次调用时在后台建好默认客户端，连 ``https://libfinance.tech:8443``\ ；
``QuoteStream`` 默认连 ``wss://libfinance.tech:9443/``\ ，票据从默认客户端取。连别的服务端：

..  code-block:: typescript

    // Node / Deno / Bun：环境变量，不改代码（第一次调用时读取）
    //   LIBFINANCE_HTTP_URL=http://127.0.0.1:8081  LIBFINANCE_WS_URL=ws://127.0.0.1:9001/  node app.js
    // 浏览器没有环境变量，在代码里设：
    import { init_client } from "@stateoftheart-quant/libfinance";
    init_client({ baseUrl: "http://127.0.0.1:8081" });          // 之后的调用都用它；也可传 fetch、headers、timeoutMs

要同时连几个服务端时仍可自己建：\ ``new LibfinanceClient({ baseUrl })``\ ，方法与上面的函数一一对应。

错误抛 ``LibfinanceError``\ ，带 ``status``\ 、\ ``code``\ 、\ ``kind``\ 、\ ``reason``\ 、\ ``retryAfter``\ ；
``error.retryable`` 表示原样重试是否有意义。表格要 Arrow 时传 ``{format: "arrow"}``\ ，得到 ``ArrayBuffer``\ 。

函数返回的 JSON 表与 Python、C++ 客户端同形：按契约的 ``present`` 规则改列名（\ ``get_price`` 的 ``session_date``
→ ``datetime``\ ）、把 Python 的索引列放在最前、\ ``list_factor_libraries`` 的记录列表换成表。
``client.call(name, args)`` 返回不经呈现的线上答复；\ ``{format: "arrow"}`` 的字节也是服务端的原表。
JavaScript 的数字是双精度，超过 2\ :sup:`53` 的整数（实时行情的纳秒 ``data_time``\ ）会舍入到约 256 ns。
每个参考页的示例都有 TypeScript 写法与它的真实输出。


自签证书
========================================

服务方使用自签证书时，客户端信任它提供的 ``selfsigned-ca.pem``\ （仍然校验域名，不要关掉校验）：

..  code-block:: bash

    curl --cacert selfsigned-ca.pem https://libfinance.tech:8443/healthz
    NODE_EXTRA_CA_CERTS=selfsigned-ca.pem node app.js           # Node：fetch 与 WebSocket 都生效
    SSL_CERT_FILE=selfsigned-ca.pem python app.py               # Python ssl / urllib；requests 用 verify="selfsigned-ca.pem"
