========
参与贡献
========

代码仓库在 `GitHub <https://github.com/StateOfTheArt-quant/libfinance>`_\ 。

报告问题
========

提 issue 时请附上 :doc:`../howto/troubleshooting` 结尾那段信息（版本号、覆盖区间、
完整调用与完整报错），这样能少一轮来回。

本地开发
========

..  code-block:: bash

    $ git clone https://github.com/StateOfTheArt-quant/libfinance
    $ cd libfinance
    $ pip install -e python
    $ pytest python/test/

部分测试需要一个在跑的服务端，通过环境变量指定；没有服务端时这些测试会自动跳过：

..  code-block:: bash

    $ LIBFINANCE_TEST_HOST=127.0.0.1 LIBFINANCE_TEST_PORT=8080 pytest python/test/

版本号
======

仓库只有一个版本号：根目录的 ``VERSION``\ 。C++ 客户端（\ ``cpp/CMakeLists.txt`` 的 ``project`` 版本、
``LIBFINANCE_VERSION``\ 、cmake 包版本）与 Python 客户端（\ ``python/VERSION`` 链到它，\ ``libfinance.__version__``\ ）
都从它读，TypeScript 客户端（\ ``ts/package.json``\ ，npm 包 ``@stateoftheart-quant/libfinance``\ ）与它相同（CI 的
``npm run check-version`` 检查），改版本时用 ``npm version <VERSION> --no-git-tag-version`` 同步。
命令行工具（\ ``cli/package.json``\ ，npm 包 ``@stateoftheart-quant/libfinance-cli``\ ）同样如此。发布：在 GitHub 上
发布 tag 为 ``v<VERSION>`` 的 Release，同时发布 PyPI 与 npm；发布流程会拒绝与 ``VERSION`` 不符的 tag。

命令行工具
==========

``cli/`` 的命令、选项和输出格式是对外约定，Agent 和脚本依赖它们。\ **新增命令行选项或环境变量须先开 issue 讨论。**\
``cli/test/interface.json`` 记录当前的约定，不一致时测试失败；有意改动时用 ``UPDATE_INTERFACE=1 npm test`` 更新。

契约版本
========

``contract/contract.json`` 的 ``version`` 是\ **接口**\ 的版本（函数名、参数及其顺序、类型、默认值、返回编码），
与上面的发布版本 ``VERSION`` 是两条线，不比大小：修 bug、提速、改文档都会发新版本，接口不变时契约版本不动；
每个发布版本只对应一份契约，一份契约可以随多个发布版本发出。

契约版本从 0.1.0 起，0.x 期间按下面的规则递增（1.0.0 之后改为常规语义化版本：破坏性升主版本，兼容新增升次版本）：

- **破坏性**\ （删除函数或参数；参数改名、改顺序、改类型、改默认值；新增必填参数；改返回编码）：0.y.z → 0.(y+1).0
- **兼容**\ （新增函数；在末尾追加可选参数；改说明文字）：0.y.z → 0.y.(z+1)
- **接口没变**\ ：不动

PR 改了契约时，CI 的 ``contract/check_version.py`` 与目标分支比对，版本没按上面的规则升就失败。
3.4.0 之前的编号已停用，0.1.0 与 3.4.0 是同一份接口。

构建文档
========

文档有中英两棵独立的源码树，各自构建：

..  code-block:: bash

    $ cd docs
    $ pip install -r requirements.txt
    $ python -m sphinx -b html source/zh build/html/zh
    $ python -m sphinx -b html source/en build/html/en

中文 RST 有两个排版陷阱：行内标记紧邻中文标点时 docutils 不认边界，
以及标题下划线按\ **显示宽度**\ 计算（中文字符占两列）。写完跑一下：

..  code-block:: bash

    $ python _shared/fix_cjk_markup.py source/zh

它会把转义空格和下划线长度一并修好，可以反复运行。

改了接口之后
============

``test/test_docs_contract.py`` 会检查每个公开接口在两棵文档树里都有对应条目，
并核对英文树里手写的签名与代码一致。新增接口后它会失败，提示你补文档。
