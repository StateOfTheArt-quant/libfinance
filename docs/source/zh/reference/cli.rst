======
命令行
======

``libfinance`` 命令让 AI Agent 和脚本不写代码就能查询数据：搜证券代码、查函数、取数都是一条命令，结果是 JSON 或文件。

需要 Node 18.3 以上：

..  code-block:: bash

    $ npm install -g @stateoftheart-quant/libfinance-cli

在 Claude Code 等 Agent 中的配置见
`cli/README.md <https://github.com/StateOfTheArt-quant/libfinance/blob/main/cli/README.md>`_\ 。

命令
====

..  code-block:: bash

    $ libfinance search 茅台              # 名称 → 代码
    $ libfinance list                     # 有哪些函数
    $ libfinance describe get_price       # 参数、默认值、返回列、示例
    $ libfinance call get_price '{"order_book_ids":["600519.XSHG"],"start_date":"2026-12-01","end_date":"2026-12-04"}'
    $ libfinance coverage                 # 行情和交易日历到哪一天
    $ libfinance guide                    # 给 Agent 的使用说明

函数、参数和返回的列与 Python 客户端相同，参数写成一个 JSON 对象。每个命令的选项见 ``libfinance <命令> --help``\ 。

读结果
======

- 成功时 stdout 是一个 JSON；失败时退出码非零，stdout 为空，stderr 是一行 JSON 错误，其中 ``hint`` 是建议的下一步。
- ``warnings`` 列出影响结论的提示，例如请求范围被收窄、结果为空、没有传 ``as_of``\ 。
- ``type`` 为 ``preview`` 表示结果较大，只显示了开头和结尾，完整数据在 ``saved_to`` 指向的文件里。
- ``--out 文件.csv`` 或 ``--out 文件.arrow`` 把完整结果存为文件；\ ``--full`` 把完整 JSON 写到 stdout。

字段、退出码和 Arrow 文件的读取方法见 `cli/README.md <https://github.com/StateOfTheArt-quant/libfinance/blob/main/cli/README.md>`_\ 。
