#!/usr/bin/env python3
from __future__ import annotations

import json as _json
import socket
import ssl
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, Optional


class RequestException(Exception):
    pass


class ConnectionError(RequestException):
    pass


class Timeout(RequestException):
    pass


class HTTPError(RequestException):
    def __init__(self, message: str, response: "Response") -> None:
        super().__init__(message)
        self.response = response


class exceptions:
    RequestException = RequestException
    ConnectionError = ConnectionError
    Timeout = Timeout
    HTTPError = HTTPError


class Headers(dict):
    def __init__(self, pairs: Any = ()) -> None:
        super().__init__()
        self.update(pairs)

    def __setitem__(self, key: str, value: str) -> None:
        super().__setitem__(key.lower(), value)

    def __getitem__(self, key: str) -> str:
        return super().__getitem__(key.lower())

    def __contains__(self, key: object) -> bool:
        return isinstance(key, str) and super().__contains__(key.lower())

    def get(self, key: str, default: Optional[str] = None) -> Optional[str]:
        return super().get(key.lower(), default)

    def update(self, pairs: Any = (), **more: str) -> None:
        items = pairs.items() if hasattr(pairs, "items") else pairs
        for key, value in list(items) + list(more.items()):
            self[key] = value


class Response:
    def __init__(self, url: str, status_code: int, headers: Any, content: bytes) -> None:
        self.url = url
        self.status_code = status_code
        self.headers = Headers(headers or ())
        self.content = content

    @property
    def ok(self) -> bool:
        return self.status_code < 400

    @property
    def encoding(self) -> str:
        for part in (self.headers.get("content-type") or "").split(";")[1:]:
            name, _, value = part.strip().partition("=")
            if name.lower() == "charset" and value:
                return value.strip('"')
        return "utf-8"

    @property
    def text(self) -> str:
        try:
            return self.content.decode(self.encoding, errors="replace")
        except LookupError:
            return self.content.decode("utf-8", errors="replace")

    def json(self) -> Any:
        return _json.loads(self.text)

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise HTTPError(f"{self.status_code} error for url: {self.url}", self)


class _KeepRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        return None


def _tls() -> ssl.SSLContext:
    try:
        import certifi
    except ImportError:
        return ssl.create_default_context()
    return ssl.create_default_context(cafile=certifi.where())


def _with_params(url: str, params: Any) -> str:
    if not params:
        return url
    pairs = params.items() if hasattr(params, "items") else params
    query = urllib.parse.urlencode([(key, value) for key, value in pairs if value is not None], doseq=True)
    if not query:
        return url
    return f"{url}{'&' if urllib.parse.urlparse(url).query else '?'}{query}"


def _body(data: Any, json: Any, headers: Headers) -> Optional[bytes]:
    if json is not None:
        if "content-type" not in headers:
            headers["Content-Type"] = "application/json"
        return _json.dumps(json).encode("utf-8")
    if data is None:
        return None
    if isinstance(data, (dict, list, tuple)):
        if "content-type" not in headers:
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        return urllib.parse.urlencode(data, doseq=True).encode("utf-8")
    return data.encode("utf-8") if isinstance(data, str) else data


class Session:
    def __init__(self) -> None:
        self.headers = Headers()

    def request(
        self,
        method: str,
        url: str,
        params: Any = None,
        headers: Optional[Dict[str, str]] = None,
        timeout: Optional[float] = None,
        allow_redirects: bool = True,
        data: Any = None,
        json: Any = None,
    ) -> Response:
        target = _with_params(url, params)
        sent = Headers(self.headers)
        sent.update(headers or {})
        body = _body(data, json, sent)
        request = urllib.request.Request(target, data=body, headers=dict(sent), method=method)
        handlers: list = [urllib.request.HTTPSHandler(context=_tls())]
        if not allow_redirects:
            handlers.append(_KeepRedirects())
        opener = urllib.request.build_opener(*handlers)
        try:
            with opener.open(request, timeout=timeout) as reply:
                return Response(reply.geturl(), reply.status, reply.headers.items(), reply.read())
        except urllib.error.HTTPError as error:
            content = error.read() if error.fp is not None else b""
            return Response(target, error.code, error.headers.items() if error.headers else (), content)
        except (socket.timeout, TimeoutError) as error:
            raise Timeout(str(error)) from error
        except urllib.error.URLError as error:
            if isinstance(error.reason, (socket.timeout, TimeoutError)):
                raise Timeout(str(error.reason)) from error
            raise ConnectionError(str(error.reason)) from error
        except OSError as error:
            raise ConnectionError(str(error)) from error

    def get(self, url: str, **kwargs: Any) -> Response:
        return self.request("GET", url, **kwargs)

    def head(self, url: str, **kwargs: Any) -> Response:
        kwargs.setdefault("allow_redirects", False)
        return self.request("HEAD", url, **kwargs)

    def post(self, url: str, **kwargs: Any) -> Response:
        return self.request("POST", url, **kwargs)

    def close(self) -> None:
        return None

    def __enter__(self) -> "Session":
        return self

    def __exit__(self, *args: Any) -> None:
        self.close()
