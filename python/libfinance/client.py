import os
import socket
import struct
import threading
import sys
from collections import deque
from concurrent.futures import Future
# Before Python 3.11 Future.result() raises concurrent.futures.TimeoutError, which is not the builtin.
from concurrent.futures import TimeoutError as _FutureTimeout
import time

import msgpack
import lz4.frame
import pandas as pd
from io import StringIO


# 全局客户端实例（单例模式）
_CLIENT = None
# The first calls may come from several threads at once: one of them connects, the others wait for it.
_CLIENT_LOCK = threading.RLock()


def _renew_client_lock():
    # Another thread of the parent may have held the lock when the process forked.
    global _CLIENT_LOCK
    _CLIENT_LOCK = threading.RLock()


if hasattr(os, "register_at_fork"):
    os.register_at_fork(after_in_child=_renew_client_lock)

def deserialize_dataframe(json_str):
    return pd.read_json(StringIO(json_str), orient='table', convert_dates=True)


def deserialize_arrow(data):
    """A table answer of the C++ server: Arrow IPC stream bytes -> DataFrame."""
    import pyarrow as pa

    table = pa.ipc.open_stream(pa.py_buffer(data)).read_all()   # bytes or a memoryview, read in place
    frame = table.to_pandas()
    # decimal128/256 columns arrive as object columns of decimal.Decimal; name them so an API can convert them
    # (an empty answer has no values to recognise them by)
    frame.attrs["decimal_columns"] = [field.name for field in table.schema if pa.types.is_decimal(field.type)]
    return frame


# ==========================================
# RPC 错误码 & 异常
# ==========================================

class RpcErrorCode:
    OK                      = 0
    # 协议层 (10xx)
    INVALID_FRAME_SIZE      = 1001
    DECODE_FAILED           = 1002
    INVALID_RPC_FORMAT      = 1003
    UNKNOWN_FRAME_TYPE      = 1004
    # 路由层 (11xx)
    FUNCTION_NOT_FOUND      = 1101
    # 鉴权层 (12xx)
    INSUFFICIENT_AUTH_LEVEL = 1201
    MISSING_REQUIRED_ROLE   = 1202
    # 执行层 (13xx)
    HANDLER_EXCEPTION       = 1301
    UNSUPPORTED_RETURN_TYPE = 1302
    HANDLER_EXECUTION_ERROR = 1303
    # 业务层 (2xxx) — 用户自定义


class RpcError(Exception):
    """RPC 调用错误，包含错误码和消息。

    ``kind`` 是服务端给出的错误类别（CoverageError、UnknownInstrumentError……），
    旧服务端不给时为 None。
    """
    def __init__(self, code: int, message: str, kind: str = None):
        self.code = code
        self.message = message
        self.kind = kind
        super().__init__(f"RpcError(code={code}): {message}")


class ArgumentError(RpcError, ValueError):
    """服务端拒绝了参数（缺少必填参数、取值不对、日期颠倒……）。也是 ValueError：参数检查从客户端移到服务端之后，
    按 ValueError 捕获的旧代码照常工作。"""

    def __str__(self):
        return self.message


class CalendarCoverageError(RpcError, ValueError):
    """查询落在 release 确认过的区间之外。

    这不是"那天没有交易"——是没人发布过那一天，所以任何答案都是猜的。服务端宁可报错，
    也不让调用方拿到一个悄悄变短的结果。"""

    def __str__(self):
        return self.message


#: 服务端错误类别 -> 抛出的异常类（其余为 RpcError）。
_ERROR_CLASSES = {
    "CalendarCoverageError": CalendarCoverageError,
    **{kind: ArgumentError for kind in ("CapabilityArgumentError", "ArgumentError", "ValueError", "TypeError",
                                        "UnsupportedTypeError", "UnknownFieldError", "InvalidFieldError")},
}


def _warn_notices(resp):
    """答复的 meta：数据版本交给按版本的缓存（省掉它自己的 ping），服务端对这次答复的说明
    （档位限制改了参数、没有这个代码……）作为 UserWarning 发出。"""
    meta = resp.get("meta") if isinstance(resp, dict) else None
    if not isinstance(meta, dict):
        return
    version = meta.get("data_version")
    if isinstance(version, str) and version:
        from libfinance.utils.cache import note_data_version
        note_data_version(version)
    notices = meta.get("notices")
    if not notices:
        return
    import warnings
    for notice in notices:
        warnings.warn(str(notice), UserWarning, stacklevel=4)


# ==========================================
# 帧协议常量 (与 C++ 服务端一致)
# ==========================================
# 帧格式: [4B body_len][1B type][4B request_id][1B flags][payload...]
# body_len = 6 + len(payload)

FRAME_LEN_SIZE = 4
FRAME_META_SIZE = 6   # type(1) + request_id(4) + flags(1)
FRAME_HEADER_SIZE = FRAME_LEN_SIZE + FRAME_META_SIZE  # 10
MAX_FRAME_BODY = 2 * 1024 * 1024 * 1024 - 1


#: While an answer is arriving, send the server an unsolicited PONG at least this often. The server
#: sends PING every 15 s and drops a connection whose last PONG is older than 45 s, but its PING is
#: queued *behind* the answer being written: on a slow link (cross-border, ~15-60 KB/s per connection)
#: a few-MB answer takes minutes, the PING arrives only after it, and the server has already closed
#: the connection ("Server closed connection." after every bulk call; once an answer outgrows the
#: buffers on the way it is cut off and the retry downloads it all again). The server's PONG handler
#: only refreshes that timestamp, so an unsolicited one is safe with every server version (PERF-03).
KEEPALIVE_INTERVAL = 10.0

#: How many connections one large query may be split across (``RpcClient.map_calls``). Measured
#: 2026-11-17 over a cross-border path: each connection starts fast (~0.9 MB/s for its first 1-2 MB)
#: and then settles at 50-80 KB/s, so a 3.2 MB get_price took 180-240 s on one connection and 23 s
#: split over 8 (33-43 s through get_price's 10 000-row parts, 4 connections: 80 s).
#: ``LIBFINANCE_PARALLEL=1`` keeps every call on the one connection.
try:
    PARALLEL_CONNECTIONS = max(1, int(os.environ.get("LIBFINANCE_PARALLEL") or 8))
except ValueError:
    PARALLEL_CONNECTIONS = 8


class FrameType:
    RPC_REQUEST = 0x01
    RPC_RESPONSE = 0x02
    PING = 0x03
    PONG = 0x04


class FrameFlags:
    NONE = 0x00
    LZ4_COMPRESSED = 0x01
    #: 请求：客户端读得懂 RAW 答复。答复：本帧是 RAW——
    #: ``[u32 header_len][msgpack 头（不压缩）][答复的字节原样]``\ ：头是去掉 result.data 的信封，字节（服务端
    #: 已压缩过的 Arrow IPC）就是 result.data，不经 lz4、不包进 msgpack，就地读取不拷贝。旧服务端不认这个
    #: 标志，照旧回 lz4 帧，两种都读。
    RAW = 0x02


# ==========================================
# 帧编解码
# ==========================================

def encode_frame(frame_type, request_id, flags, payload=b''):
    body_len = FRAME_META_SIZE + len(payload)
    header = struct.pack('!IBI B', body_len, frame_type, request_id, flags)
    return header + payload


def encode_rpc_request(request_id, function_name, args, compress=True):
    request_data = {"function": function_name, "args": args}
    raw_payload = msgpack.packb(request_data, use_bin_type=True)

    if compress:
        payload = lz4.frame.compress(raw_payload)
        flags = FrameFlags.LZ4_COMPRESSED
    else:
        payload = raw_payload
        flags = FrameFlags.NONE

    return encode_frame(FrameType.RPC_REQUEST, request_id, flags | FrameFlags.RAW, payload)


def encode_control_frame(frame_type, request_id=0):
    return encode_frame(frame_type, request_id, FrameFlags.NONE)


def decode_payload(flags, payload):
    if flags & FrameFlags.RAW:
        # 头之后的字节就是 result.data：交出一个 memoryview（不拷贝），Arrow 直接在接收缓冲上读
        view = memoryview(payload)
        (header_len,) = struct.unpack_from('!I', view, 0)
        if 4 + header_len > len(view):
            raise ValueError("RAW frame header runs past its end")
        envelope = msgpack.unpackb(view[4:4 + header_len], raw=False)
        if isinstance(envelope, dict) and isinstance(envelope.get("result"), dict):
            envelope["result"]["data"] = view[4 + header_len:]
        return envelope
    if flags & FrameFlags.LZ4_COMPRESSED:
        decompressed = lz4.frame.decompress(payload)
    else:
        decompressed = payload
    return msgpack.unpackb(decompressed, raw=False)


# ==========================================
# RPC Client
# ==========================================

class RpcClient:
    """
    Thread-safe RPC client for libfinance servers.

    Supports synchronous (call) and asynchronous (call_async) invocation,
    automatic PING/PONG heartbeat handling, and concurrent requests over
    a single TCP connection.

    A lost connection is reopened by the next call: the server may close it at any time -- a
    blue-green switch drains the old instance and then stops it, a restart, a proxy's idle
    timeout -- and a long-lived client must not stay dead after that. Requests in flight when it
    drops fail at once (ConnectionError), so the caller's retry goes to the new connection instead
    of waiting out its timeout.
    """
    request_timeout = 300
    request_attempt_count = 3
    _expired_request_limit = 1024

    def __init__(self, host='127.0.0.1', port=8080):
        self.host = host
        self.port = port
        self.sock = None
        self.running = False
        # The process that opened the connection. After os.fork() the child inherits the socket but not
        # the reader thread: its answers would be read by the parent, and the two processes' request ids
        # collide, so one could be handed the other's answer. _ensure_own_process() gives a child its own.
        self._pid = os.getpid()

        self._next_id = 0
        self._id_lock = threading.Lock()
        # Frames from several threads must not interleave on the stream: sendall() of a frame larger than
        # the socket buffer is several send() calls, and another thread's bytes could land in between.
        self._send_lock = threading.Lock()

        self._pending = {}
        # A timed-out request keeps running on the server: the wire protocol has no cancellation.
        # Remember a bounded number of those ids so their eventual answers are recognized as late,
        # rather than reported as a protocol error ("unknown request_id").
        self._expired_requests = set()
        self._expired_request_order = deque()
        self._pending_lock = threading.Lock()

        self._reader_thread = None

        self._last_recv_time = None
        self._last_recv_lock = threading.Lock()

        self._connect_lock = threading.Lock()

        # login 的账号：登录只对当前这条连接生效（服务端把等级记在连接上），所以重连后要再登录一次，
        # 否则调用者会不知不觉退回匿名档。只在内存里，不落盘。
        self._credentials = None
        self.auth_level = 0

        # Further connections to the same server for map_calls, opened on first use.
        self._siblings = []
        self._siblings_lock = threading.Lock()

    def connect(self):
        if self.sock:
            self.close()

        self.sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.sock.settimeout(5)
        self.sock.connect((self.host, self.port))
        self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)

        self.running = True
        self._last_recv_time = self._now()

        self._reader_thread = threading.Thread(target=self._reader_loop, daemon=True)
        self._reader_thread.start()

    def close(self):
        self.running = False
        if self.sock:
            try:
                self.sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            self.sock.close()
            self.sock = None

        with self._pending_lock:
            for fut in self._pending.values():
                fut.set_exception(ConnectionError("Connection closed"))
            self._pending.clear()
            self._expired_requests.clear()
            self._expired_request_order.clear()

        if self._reader_thread and self._reader_thread.is_alive():
            self._reader_thread.join(timeout=2)

    def _ensure_own_process(self):
        """After os.fork(): forget the parent's connection without touching it, then start afresh.

        The inherited socket is the parent's live connection, so it is neither shut down nor used (a
        shutdown would cut the parent off too); closing the child's copy of the descriptor is harmless.
        The locks may have been held by a parent thread at fork time and are replaced as well.
        """
        if self._pid == os.getpid():
            return
        self._pid = os.getpid()
        inherited, self.sock = self.sock, None
        if inherited is not None:
            try:
                os.close(inherited.detach())   # the child's descriptor only; no shutdown()
            except OSError:
                pass
        self.running = False
        self._reader_thread = None
        self._id_lock = threading.Lock()
        self._send_lock = threading.Lock()
        self._pending_lock = threading.Lock()
        self._last_recv_lock = threading.Lock()
        self._connect_lock = threading.Lock()
        self._siblings_lock = threading.Lock()   # the siblings reset themselves the same way
        self._pending = {}
        self._expired_requests = set()
        self._expired_request_order = deque()

    def _send(self, frame):
        with self._send_lock:
            sock = self.sock
            if sock is None:
                raise ConnectionError("Not connected to server {}:{}".format(self.host, self.port))
            sock.sendall(frame)

    def _ensure_connected(self):
        """Reopen a connection the server (or the network) closed. One caller reconnects; the others
        that raced it find it open."""
        self._ensure_own_process()
        if self.running:
            return
        with self._connect_lock:
            if self.running:
                return
            try:
                self.connect()
            except OSError as error:
                raise ConnectionError(
                    "Not connected to server {}:{}: {}".format(self.host, self.port, error)) from error
            if self._credentials is not None:
                try:
                    self._login(*self._credentials)
                except Exception:
                    # 登不上就不留这条连接：带着匿名档继续答，比报错更难察觉
                    self.close()
                    raise

    def login(self, username, password, timeout=None):
        """以账号登录，之后的调用按账号等级取数；断线重连后自动重新登录。

        :return: 服务端的答复，``{"status": "successful", "level": .., "user_id": ..}``
        :raises PermissionError: 账号或密码不对，或服务端没有开启登录
        """
        self._ensure_connected()
        result = self._login(username, password, timeout)
        self._credentials = (username, password)
        return result

    def _login(self, username, password, timeout=None):
        result = self.call("login", {"username": username, "password": password}, timeout)
        if not isinstance(result, dict) or result.get("status") != "successful":
            message = result.get("message") if isinstance(result, dict) else result
            raise PermissionError("libfinance login failed: {}".format(message))
        self.auth_level = result.get("level", 0)
        return result

    def call_raw(self, function_name, args=None, timeout=None):
        """Send an RPC request and wait synchronously for the raw envelope."""
        if args is None:
            args = {}
        if timeout is None:
            timeout = self.request_timeout
        self._ensure_connected()

        req_id = self._alloc_id()
        future = Future()

        with self._pending_lock:
            self._pending[req_id] = future

        frame = encode_rpc_request(req_id, function_name, args)
        try:
            self._send(frame)
        except socket.error as e:
            with self._pending_lock:
                self._pending.pop(req_id, None)
            raise IOError(f"Failed to send request: {e}")

        try:
            return future.result(timeout=timeout)
        except (TimeoutError, _FutureTimeout):
            with self._pending_lock:
                # If the reader won the race and already consumed the answer, there will be no
                # late frame to classify. Only remember ids actually removed here.
                if self._pending.pop(req_id, None) is not None:
                    self._expired_requests.add(req_id)
                    self._expired_request_order.append(req_id)
                    while len(self._expired_request_order) > self._expired_request_limit:
                        self._expired_requests.discard(self._expired_request_order.popleft())
            raise TimeoutError(
                f"RPC '{function_name}' timeout after {timeout}s (req_id={req_id})"
            )

    def call(self, function_name, args=None, timeout=None):
        """Send an RPC request, auto-unwrap envelope, return result or raise RpcError."""
        resp = self.call_raw(function_name, args, timeout)
        return self._unwrap_envelope(resp)

    def map_calls(self, function_name, args_list, timeout=None):
        """Run one call per ``args_list`` entry, each on its own connection, and return the results
        in order. The first runs on this connection; the others on sibling connections to the same
        server that carry this connection's login (the server keeps the level on the connection, so
        an anonymous sibling would answer at the anonymous tier and quota). A refusal (RpcError) of
        any part is raised, the first in order, after every part has finished.

        Splitting helps where each TCP connection is throttled after its first megabytes (PERF-03);
        it costs the server nothing extra beyond the per-part request overhead.
        """
        args_list = list(args_list)
        if len(args_list) <= 1:
            return [self.call(function_name, args, timeout) for args in args_list]
        clients = [self] + self._sibling_clients(len(args_list) - 1)
        results, errors = [None] * len(args_list), [None] * len(args_list)

        def run(index):
            try:
                client = clients[index % len(clients)]
                results[index] = client(function_name, **args_list[index]) if timeout is None else \
                    client.call(function_name, args_list[index], timeout)
            except BaseException as error:   # re-raised in the caller's thread below
                errors[index] = error

        threads = [threading.Thread(target=run, args=(index,), daemon=True) for index in range(len(args_list))]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        for error in errors:
            if error is not None:
                raise error
        return results

    def _sibling_clients(self, count):
        self._ensure_own_process()
        with self._siblings_lock:
            while len(self._siblings) < count:
                self._siblings.append(RpcClient(self.host, self.port))
            siblings = self._siblings[:count]
            for sibling in siblings:
                sibling._ensure_own_process()
                if sibling._credentials != self._credentials:
                    # a login or logout on this client since the sibling was opened: start it over
                    sibling.close()
                    sibling._credentials = self._credentials
                    sibling.auth_level = 0
                sibling._ensure_connected()   # connects, and logs in with _credentials when set
            return siblings

    def call_async(self, function_name, args=None):
        """Send an RPC request and return a Future (non-blocking)."""
        if args is None:
            args = {}
        self._ensure_connected()

        req_id = self._alloc_id()
        future = Future()

        with self._pending_lock:
            self._pending[req_id] = future

        frame = encode_rpc_request(req_id, function_name, args)
        try:
            self._send(frame)
        except socket.error as e:
            with self._pending_lock:
                self._pending.pop(req_id, None)
            future.set_exception(IOError(f"Failed to send request: {e}"))

        return future

    def send_ping(self):
        self._ensure_own_process()
        if not self.running:
            return
        frame = encode_control_frame(FrameType.PING)
        try:
            self._send(frame)
        except socket.error:
            pass

    @property
    def seconds_since_last_recv(self):
        with self._last_recv_lock:
            if self._last_recv_time is None:
                return float('inf')
            return (self._now() - self._last_recv_time).total_seconds()

    # --- internal ---

    @staticmethod
    def _unwrap_envelope(resp):
        """Unwrap the unified envelope. Return result on success, raise RpcError on error."""
        if not isinstance(resp, dict):
            return resp
        _warn_notices(resp)
        status = resp.get("status")
        if status == "error":
            code = resp.get("code", -1)
            message = resp.get("message", "Unknown error")
            kind = resp.get("kind")
            raise _ERROR_CLASSES.get(kind, RpcError)(code, message, kind)
        if "result" in resp:
            raw_output = resp["result"]
            if isinstance(raw_output, dict) and raw_output.get("type") == "pandas":
                return deserialize_dataframe(raw_output.get("data"))
            elif isinstance(raw_output, dict) and raw_output.get("type") == "arrow":
                return deserialize_arrow(raw_output.get("data"))
            else:
                return raw_output
        return resp

    def _alloc_id(self):
        with self._id_lock:
            self._next_id += 1
            return self._next_id

    @staticmethod
    def _now():
        import datetime
        return datetime.datetime.now()

    def _recv_exact(self, n):
        # Into one preallocated buffer: ``data += chunk`` copies everything received so far on every
        # chunk, which is quadratic in the answer (hundreds of MB arrive in tens of thousands of chunks).
        data = bytearray(n)
        view = memoryview(data)
        got = 0
        keepalive = time.monotonic()
        while got < n and self.running:
            try:
                count = self.sock.recv_into(view[got:], n - got)
            except socket.timeout:
                continue
            except socket.error as e:
                if self.running:
                    print(f"Socket error in reader: {e}", file=sys.stderr)
                return b''
            if not count:
                if self.running:
                    print("Server closed connection.", file=sys.stderr)
                self.running = False
                return b''
            got += count
            if got < n and time.monotonic() - keepalive >= KEEPALIVE_INTERVAL:
                keepalive = time.monotonic()
                self._send_keepalive()
        return data

    def _send_keepalive(self):
        """An unsolicited PONG while a long answer is arriving (see KEEPALIVE_INTERVAL)."""
        try:
            self._send(encode_control_frame(FrameType.PONG))
        except (OSError, AttributeError):
            pass   # the read that follows reports a dead connection

    def _read_one_frame(self):
        len_data = self._recv_exact(FRAME_LEN_SIZE)
        if not len_data or len(len_data) < FRAME_LEN_SIZE:
            return None

        body_len = struct.unpack('!I', len_data)[0]

        # Arrow answers of a large query run to hundreds of MB; the cap only guards against a
        # corrupt length.
        if body_len < FRAME_META_SIZE or body_len > MAX_FRAME_BODY:
            print(f"Invalid frame body_len: {body_len}", file=sys.stderr)
            self.running = False
            return None

        body_data = self._recv_exact(body_len)
        if not body_data or len(body_data) < body_len:
            return None

        frame_type = body_data[0]
        request_id = struct.unpack('!I', body_data[1:5])[0]
        flags = body_data[5]
        payload = memoryview(body_data)[FRAME_META_SIZE:]   # a view: a large answer is not copied again

        return frame_type, request_id, flags, payload

    def _reader_loop(self):
        while self.running:
            try:
                result = self._read_one_frame()
                if result is None:
                    continue

                frame_type, request_id, flags, payload = result

                with self._last_recv_lock:
                    self._last_recv_time = self._now()

                if frame_type == FrameType.PING:
                    pong = encode_control_frame(FrameType.PONG, request_id)
                    try:
                        self._send(pong)
                    except socket.error:
                        pass

                elif frame_type == FrameType.PONG:
                    pass

                elif frame_type == FrameType.RPC_RESPONSE:
                    try:
                        response_data = decode_payload(flags, payload)
                    except Exception as e:
                        print(f"Failed to decode response payload: {e}", file=sys.stderr)
                        # "message" is what _unwrap_envelope reports; under any other key the caller
                        # only ever saw "Unknown error".
                        response_data = {"status": "error", "code": RpcErrorCode.DECODE_FAILED,
                                         "message": f"cannot decode the answer: {e}"}

                    with self._pending_lock:
                        future = self._pending.pop(request_id, None)
                        expired = request_id in self._expired_requests
                        if expired:
                            self._expired_requests.remove(request_id)

                    if future:
                        future.set_result(response_data)
                    elif not expired:
                        print(
                            f"Received response for unknown request_id={request_id}",
                            file=sys.stderr,
                        )
                else:
                    print(f"Unknown frame type: 0x{frame_type:02x}", file=sys.stderr)

            except Exception as e:
                if self.running:
                    print(f"Reader loop error: {e}", file=sys.stderr)
                self.running = False
                break

        with self._pending_lock:
            for fut in self._pending.values():
                if not fut.done():
                    fut.set_exception(ConnectionError("Connection lost"))
            self._pending.clear()

    def __getattr__(self, api_name):
        # Only public names are remote functions. A private or dunder name that is not an attribute is
        # a typo or a probe (hasattr, copy, pickle): it must be an AttributeError, not a silent RPC.
        if api_name.startswith("_"):
            raise AttributeError("{!r} object has no attribute {!r}".format(type(self).__name__, api_name))
        return lambda **kwargs: self(api_name, **kwargs)

    def __call__(self, api_name, **kwargs):
        """Call a server function. Only a call that never got the server's answer is retried.

        * RpcError -- the server answered and refused (unknown field, coverage, bad argument): the same
          request gets the same refusal, so it is raised at once instead of being sent 3 times with
          1.2 s of sleeps.
        * TimeoutError -- the server keeps executing a timed-out request; retrying duplicates the work.
        * ConnectionError / OSError -- the request may never have arrived: retried on a new connection.
        """
        err = None
        for attempt_index in range(self.request_attempt_count):
            try:
                return self.call(api_name, kwargs)
            except (RpcError, TimeoutError, _FutureTimeout):
                raise
            except OSError as ex:
                err = ex
                if attempt_index < self.request_attempt_count - 1:
                    time.sleep(0.6)
        raise err


# 默认懒连接参数。**先读环境变量，读不到才用内置值**：
#
#     export LIBFINANCE_HOST=127.0.0.1        # 指向本机服务
#     export LIBFINANCE_PORT=8080
#
# 这样本地调试不必在每个脚本里写一行 init_client(host="127.0.0.1")，也就不会有人
# 把那一行误提交上去。**不设变量时与从前逐字相同**，对外发布的默认行为不变。
#
# 注意内置默认值 libfinance.tech 是**活的生产环境**：不设变量、也不显式 init_client
# 时，第一次调 api 就会静默连到线上，而不是"连不上"。
#
# 取值发生在 import 时，所以 export 必须在 `import libfinance` 之前。
#
# 用 `or` 而不是 get(key, default)：`export LIBFINANCE_HOST=` 这种空值该退回默认，
# 而不是拿一个空 host 去连。端口必须 int()，环境变量永远是字符串，直接交给 socket
# 会炸在很深的地方、报一个与真正原因毫无关系的错。
_DEFAULT_HOST = os.environ.get("LIBFINANCE_HOST") or "libfinance.tech"
_DEFAULT_PORT = int(os.environ.get("LIBFINANCE_PORT") or 8080)

# 初始化函数
def init_client(host: str = _DEFAULT_HOST, port: int = _DEFAULT_PORT):
    global _CLIENT
    with _CLIENT_LOCK:
        if _CLIENT is None:
            client = RpcClient(host, port)
            client.connect()
            _CLIENT = client          # visible to other threads only once it is connected

def login(username: str, password: str):
    """以账号登录默认客户端（第一次调用时自动连接）。见 :meth:`RpcClient.login`。"""
    return get_client().login(username, password)


def get_client():
    if _CLIENT is None:
        try:
            init_client(host=_DEFAULT_HOST, port=_DEFAULT_PORT)
        except Exception as e:
            raise RuntimeError(
                f"Client auto-connect to {_DEFAULT_HOST}:{_DEFAULT_PORT} failed: {e}. "
                "Call init_client(host=..., port=...) explicitly before using libfinance.api.*"
            ) from e
    return _CLIENT
