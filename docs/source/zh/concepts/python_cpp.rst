Python、C++ 与 TypeScript 统一的函数设计
====================================================================================================

研究多在 Python 里做，回测引擎、因子计算和实盘系统常在 C++ 里跑，网页与 Node 服务用 TypeScript。
几边的数据接口只要在函数名、默认值或校验上差一点，策略从研究迁到生产时，
数字就会悄悄变掉，而且很难追查。libfinance 的 Python、C++ 与 TypeScript 客户端按同一份契约实现：
同一个函数，名称、参数与默认值、校验与报错、返回的列都相同。

一份契约，三种实现
------------------------------

仓库里的 ``contract/contract.json`` 是三种客户端共同的依据。它列出全部 34 个公开函数，
每个函数写明：

.. list-table::
   :header-rows: 1
   :widths: 25 75

   * - 项目
     - 约定的内容
   * - 名称与模块
     - ``get_price``\ 、\ ``all_instruments``\ ……三种语言同名
   * - 参数
     - 顺序、类型与默认值，例如 ``adjust_type`` 默认 ``"pre"``
   * - 返回
     - 表格的列与索引，或日期列表、对象
   * - 线上函数
     - 每个公开函数都是服务端的同名函数：参数检查、组合、行序、数值类型与说明只在服务端做一次
   * - 呈现
     - 客户端对答复做的语言上的整理（\ ``present``\ ）：列改名、索引、记录列表成表，三种客户端照同一条规则做

Python 与 C++ 客户端走 TCP，各自实现线上协议（帧、msgpack、LZ4），不依赖服务端的任何库；
TypeScript 客户端走 HTTP（\ ``POST /v1/<函数名>``\ ），方法由契约生成。
三种客户端共用仓库的版本号（\ ``VERSION``\ ），同一个版本号对应同一份契约。

同一次查询的三种写法
------------------------------

.. code-block:: python

   import libfinance as lf

   bars = lf.get_price(["600000.XSHG", "AAPL.US"], "2024-03-01", "2024-03-05", adjust_type="none")
   factors = lf.get_factor_exposure(["600000.XSHG", "000001.XSHE"], "system/alpha158",
                                    "2026-09-07", "2026-09-10")

.. code-block:: cpp

   #include <libfinance/libfinance.hpp>
   namespace lf = libfinance;

   lf::Table bars = lf::get_price({"600000.XSHG", "AAPL.US"}, "2024-03-01", "2024-03-05",
                                  "1d", {}, false, true, "none");
   lf::Table factors = lf::get_factor_exposure({"600000.XSHG", "000001.XSHE"}, "system/alpha158",
                                               "2026-09-07", "2026-09-10");

.. code-block:: typescript

   import * as lf from "@stateoftheart-quant/libfinance";

   const bars = await lf.get_price({ order_book_ids: ["600000.XSHG", "AAPL.US"], start_date: "2024-03-01",
                                     end_date: "2024-03-05", adjust_type: "none" });
   const factors = await lf.get_factor_exposure({ order_book_ids: ["600000.XSHG", "000001.XSHE"],
                                                  factor_names: "system/alpha158",
                                                  start_date: "2026-09-07", end_date: "2026-09-10" });

C++ 没有关键字参数，按契约里的参数顺序传；TypeScript 传一个以参数名为键的对象。省略的参数取同样的默认值。

类型如何对应
------------------------------

.. list-table::
   :header-rows: 1
   :widths: 25 40 35

   * - Python
     - C++
     - TypeScript
   * - 日期：\ ``str``\ 、\ ``date``\ 、\ ``int``
     - ``DateLike``\ ：\ ``"2024-03-01"``\ 、\ ``"20240301"``\ 、\ ``20240301``\ 、\ ``lf::Date``
     - ISO 日字符串 ``"2024-03-01"``
   * - 一个代码或代码列表
     - ``Codes``\ ：\ ``"600000.XSHG"`` 或 ``{"600000.XSHG", "AAPL.US"}``
     - ``"600000.XSHG"`` 或 ``["600000.XSHG", "AAPL.US"]``
   * - ``None``
     - ``std::nullopt``\ ，或省略
     - 省略该键
   * - ``pandas.DataFrame``
     - ``arrow::Table``\ （\ ``lf::Table``\ ）；Python 的索引列在 C++ 里是普通列，列名相同
     - ``{columns, rows}``\ ：索引列放在最前，列名相同；或 ``{format: "arrow"}`` 的 Arrow 字节
   * - 告警：\ ``warnings``\ （\ ``UserWarning``\ ）
     - ``lf::set_warning_handler``
     - 结果的 ``notices``
   * - ``ValueError``
     - ``std::invalid_argument``
     - ``LibfinanceError``\ （\ ``status`` 400）
   * - 服务端返回的错误
     - ``lf::RpcError``\ ：\ ``code()``\ 、\ ``message()``\ 、\ ``kind()``
     - ``LibfinanceError``\ ：\ ``status``\ 、\ ``code``\ 、\ ``kind``\ 、\ ``message``

TypeScript 的函数是异步的，返回 ``{data, notices, dataVersion, quota, ...}``\ ，表格、日期列表等在 ``data`` 里。

有几处形式上的差别是有意保留的：单个代码调用 ``instruments`` 时，Python 返回一个对象或
``None``\ ，C++ 总是返回列表，TypeScript 返回服务端的对象或 ``null``\ ；Python 的告警走 ``warnings``\ ，
C++ 走 ``lf::set_warning_handler``\ ，TypeScript 放在 ``notices``\ ；JavaScript 的数字是双精度，
超过 2\ :sup:`53` 的整数（实时行情的纳秒时间戳）会舍入。

如何保证一致
------------------------------

契约写下来不等于实现一致，所以仓库里另有一套核对：\ ``contract/conformance/`` 把同一组调用
分别经 Python 客户端、C++ 客户端、TypeScript 客户端与裸 HTTP 发给同一个服务端，逐项比对答案——表格按列名与行，
日期按 ISO 日，数值按 1e-9 相对误差，错误按类别与消息，告警按列表。用例包括正常查询，
也包括参数错误、越界日期和未知代码，因为报错是否一致与结果是否一致同样重要。
另有检查确认 C++ 与 TypeScript 客户端的函数清单覆盖契约的全部函数。参考页的每个示例都有三种写法，
输出都是实际运行得到的。

C++ 客户端的安装与使用见
`cpp/README.md <https://github.com/StateOfTheArt-quant/libfinance/blob/main/cpp/README.md>`_\ ，
TypeScript 客户端见 `ts/README.md <https://github.com/StateOfTheArt-quant/libfinance/blob/main/ts/README.md>`_\ 。
