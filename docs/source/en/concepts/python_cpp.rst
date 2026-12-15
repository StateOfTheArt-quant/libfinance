One function design for Python, C++ and TypeScript
==================================================

Research usually happens in Python; backtest engines, factor pipelines and
trading systems often run in C++; web pages and Node services use TypeScript.
If the data interfaces differ by a default value or a validation rule, a
strategy moved from research to production changes its numbers quietly, and
the cause is hard to find. libfinance's Python, C++ and TypeScript clients
implement one contract: the same function has the same name, parameters and
defaults, validation and errors, and returned columns.

One contract, three implementations
-----------------------------------

``contract/contract.json`` in the repository is what all three clients follow.
It lists all 34 public functions, each with:

.. list-table::
   :header-rows: 1
   :widths: 25 75

   * - Item
     - What it fixes
   * - Name and module
     - ``get_price``, ``all_instruments`` ... the same in all three languages
   * - Parameters
     - Order, type and default, e.g. ``adjust_type`` defaults to ``"pre"``
   * - Returns
     - A table's columns and index, or a list of dates, or an object
   * - Wire functions
     - Every public function is the server's function of the same name: checks, composition, row order,
       number types and notices are done once, on the server
   * - Presentation
     - What a client does to the answer for its language (``present``): column renames, the index, a list
       of records as a table; all three clients apply the same rules

The Python and C++ clients speak TCP and implement the wire protocol themselves
(frames, msgpack, LZ4), depending on no server library; the TypeScript client
speaks HTTP (``POST /v1/<function>``) and its methods are generated from the
contract. All three share the repository version (``VERSION``): one version
number means one contract.

One query, three languages
--------------------------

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

C++ has no keyword arguments: pass them in the contract's order. TypeScript
takes one object keyed by parameter name. Omitted ones take the same defaults.

How the types map
-----------------

.. list-table::
   :header-rows: 1
   :widths: 25 40 35

   * - Python
     - C++
     - TypeScript
   * - Dates: ``str``, ``date``, ``int``
     - ``DateLike``: ``"2024-03-01"``, ``"20240301"``, ``20240301``, ``lf::Date``
     - An ISO day string, ``"2024-03-01"``
   * - One code or a list of codes
     - ``Codes``: ``"600000.XSHG"`` or ``{"600000.XSHG", "AAPL.US"}``
     - ``"600000.XSHG"`` or ``["600000.XSHG", "AAPL.US"]``
   * - ``None``
     - ``std::nullopt``, or omitted
     - The key omitted
   * - ``pandas.DataFrame``
     - ``arrow::Table`` (``lf::Table``); Python's index columns are ordinary columns with the same names
     - ``{columns, rows}``: the index columns first, same names; or Arrow bytes with ``{format: "arrow"}``
   * - Warnings: ``warnings`` (``UserWarning``)
     - ``lf::set_warning_handler``
     - The result's ``notices``
   * - ``ValueError``
     - ``std::invalid_argument``
     - ``LibfinanceError`` (``status`` 400)
   * - An error returned by the server
     - ``lf::RpcError``: ``code()``, ``message()``, ``kind()``
     - ``LibfinanceError``: ``status``, ``code``, ``kind``, ``message``

TypeScript functions are asynchronous and return ``{data, notices, dataVersion,
quota, ...}``; the table, list of dates and so on is ``data``.

A few differences of form are deliberate: for a single code, Python's
``instruments`` returns one object or ``None``, C++ always returns a list and
TypeScript returns the server's object or ``null``; Python warns through
``warnings``, C++ through ``lf::set_warning_handler``, TypeScript through
``notices``; JavaScript numbers are doubles, so integers beyond 2\ :sup:`53`
(live quotes' nanosecond timestamps) are rounded.

How consistency is checked
--------------------------

A written contract does not make implementations agree, so the repository
checks them: ``contract/conformance/`` sends the same calls through the Python
client, the C++ client, the TypeScript client and plain HTTP to one server and
compares the answers item by item -- tables by column names and rows, dates as
ISO days, numbers to a relative 1e-9, errors by kind and message, warnings as
lists. The cases include normal queries as well as bad arguments, out-of-range
dates and unknown codes: errors must agree as much as results. Further checks
confirm that the C++ and TypeScript clients cover every function in the
contract. Every example on the reference pages is written in all three
languages, with the output it actually printed.

For installing and using the C++ client, see
`cpp/readme_en.md <https://github.com/StateOfTheArt-quant/libfinance/blob/main/cpp/readme_en.md>`_;
for the TypeScript client, `ts/README.md <https://github.com/StateOfTheArt-quant/libfinance/blob/main/ts/README.md>`_.
