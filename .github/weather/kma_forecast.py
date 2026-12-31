"""Prepare Yeongam's public hourly KMA forecast. No SFM database or dependencies required."""

from __future__ import annotations

import argparse
import errno
from http.client import HTTPSConnection
from datetime import datetime, timedelta, timezone
import json
from itertools import islice
import os
from pathlib import Path
import re
import socket
import tempfile
from xml.etree import ElementTree
from urllib.parse import unquote, urlencode, urlsplit
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, ProxyHandler, build_opener


URL = "https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst"
KST = timezone(timedelta(hours=9))
HOUR = timedelta(hours=1)
SITES = {f"Y{i:02}" for i in range(1, 7)} | {"rda-526821A001"}
PAGE_SIZE = 1000
MAX_BYTES = 2_000_000
COLUMNS = {
    "TMP": "temperature", "REH": "humidity", "WSD": "wind", "POP": "probability",
    "PCP": "rain", "SKY": "sky", "PTY": "precip",
}


class ForecastError(Exception):
    """An error whose fixed message can safely appear in an Actions log."""


class NotReady(ForecastError):
    """A forecast cycle may not be available yet, unlike a rejected service key."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ForecastError("기상청 API의 리디렉션을 거부했습니다.")


def read_key(value):
    # Both the URL-encoded and decoded keys are used by the public portal.
    # A '+' in the decoded value is literal, not a form-space.
    key = unquote(value.strip())
    if not re.fullmatch(r"[a-zA-Z0-9+/_=-]{10,256}", key):
        raise ForecastError("KMA_SERVICE_KEY 등록 상태와 인증키 형식을 확인하세요.")
    return key


def validate_grids(grids):
    if not isinstance(grids, dict) or set(grids) != SITES:
        raise ForecastError("공개 관측지 목록과 예보 지점 목록이 다릅니다.")
    for pair in grids.values():
        if not (type(pair) is list and len(pair) == 2 and type(pair[0]) is type(pair[1]) is int
                and 1 <= pair[0] <= 149 and 1 <= pair[1] <= 253):
            raise ForecastError("기상청 예보 격자를 확인하세요.")


def latest_issue(now):
    """Use the latest KST issuance with a 15-minute publication allowance."""
    ready = now.astimezone(KST) - timedelta(minutes=15)
    return ready.replace(minute=0, second=0, microsecond=0) - ((ready.hour - 2) % 3) * HOUR


def _transport_stage():
    """Test the exact same service without a service key or any station data.

    Return fixed labels only: errors often echo the complete private request.
    """
    stage = "DNS"
    endpoint = urlsplit(URL)
    connection = None
    try:
        socket.getaddrinfo(endpoint.hostname, 443, type=socket.SOCK_STREAM)
        stage = "TCP/TLS"
        connection = HTTPSConnection(endpoint.hostname, timeout=12)
        connection.connect()
        stage = "HTTP"
        connection.request("GET", endpoint.path)
        reply = connection.getresponse()
        return "NO_KEY_HTTP_" + str(int(reply.status))
    except (OSError, URLError, ValueError) as exc:
        code = getattr(exc, "winerror", None) or getattr(exc, "errno", None)
        return stage + "_FAILED" + (("_" + str(code)) if type(code) is int else "")
    except Exception:
        return stage + "_FAILED"
    finally:
        if connection is not None:
            connection.close()


def _get(opener, url):
    # Never follow redirects, send the query to a proxy, print a URL, or save a response.
    try:
        with opener.open(url, timeout=35) as response:
            if response.status != 200:
                raise ValueError
            raw = response.read(MAX_BYTES + 1)
            if len(raw) > MAX_BYTES:
                raise ValueError
        if raw.lstrip().startswith(b"<") and b"dataType=XML" in url.encode():
            if b"<!DOCTYPE" in raw or b"<!ENTITY" in raw:
                raise ValueError
            root = ElementTree.fromstring(raw)
            if root.tag != "response":
                raise ValueError
            return {"response":{"header":{"resultCode":root.findtext("header/resultCode")},
                                "body":{"totalCount":root.findtext("body/totalCount"),
                                        "pageNo":root.findtext("body/pageNo"),
                                        "items":{"item":[{field.tag:field.text for field in item}
                                                         for item in root.findall("body/items/item")]}}}}
        data = json.loads(raw.decode("utf-8-sig"))
        if not isinstance(data, dict):
            raise ValueError
        return data
    except ForecastError:
        raise
    except HTTPError as exc:
        raise ForecastError(f"기상청 HTTP {int(exc.code)} 응답입니다.") from None
    except (URLError, OSError) as exc:
        reason = getattr(exc, "reason", exc)
        code = getattr(reason, "winerror", None) or getattr(reason, "errno", None)
        host_check = _transport_stage()
        failure = " · 연결 검사: " + host_check + (" / OS " + str(code) if type(code) is int else "")
        if isinstance(reason, TimeoutError) or getattr(reason, "errno", None) == errno.ETIMEDOUT:
            raise ForecastError("기상청 서버 연결 또는 응답 시간 초과" + failure) from None
        if isinstance(reason, socket.gaierror):
            raise ForecastError("기상청 API 도메인 해석 실패" + failure) from None
        raise ForecastError("기상청 서버와의 HTTPS 통신 중 연결이 끊겼습니다." + failure) from None
    except (json.JSONDecodeError, UnicodeDecodeError):
        # Only extract the numeric error code, never the gateway body or request URL.
        match = re.search(rb"<returnReasonCode>\s*(\d{1,3})\s*</returnReasonCode>", raw)
        code = match[1].decode() if match else "unknown"
        raise ForecastError("기상청 JSON이 아닌 응답입니다. 게이트웨이 상태 코드: " + code) from None
    except Exception:
        raise ForecastError("기상청 API 요청 실패: 서비스 승인, 인증키와 응답 상태를 확인하세요.") from None


def _rows(key, issue, grid, fetch, *, size=PAGE_SIZE, fmt="JSON"):
    params = dict(serviceKey=key, pageNo=1, numOfRows=size, dataType=fmt,
                  base_date=issue.strftime("%Y%m%d"), base_time=issue.strftime("%H00"),
                  nx=grid[0], ny=grid[1])
    total = None
    received = 0
    for page in range(1, (5000 + size - 1) // size + 1):
        result = fetch(URL + "?" + urlencode({**params, "pageNo":page}))
        response = result.get("response") or {}
        code = str(response.get("header", {}).get("resultCode", ""))
        if code == "03":
            raise NotReady("발표 자료가 아직 준비되지 않았습니다.")
        if code != "00":
            safe_code = code if re.fullmatch("[0-9]{2,3}", code) else "unknown"
            raise ForecastError("기상청 서비스 상태 코드: " + safe_code)
        body = response.get("body") or {}
        if not body or str(body.get("totalCount")) == "0":
            raise NotReady("발표 자료가 비어 있습니다.")
        if int(body["pageNo"]) != page or not 0 < int(body["totalCount"]) <= 5000:
            raise ForecastError("기상청 페이지 정보가 올바르지 않습니다.")
        if total is None:
            total = int(body["totalCount"])
        rows = (body.get("items") or {}).get("item")
        if total != int(body["totalCount"]) or not isinstance(rows, list) or not rows or len(rows) > size:
            raise NotReady("예보 페이지가 누락되었습니다.")
        for row in rows:
            if (row["baseDate"] != params["base_date"] or row["baseTime"] != params["base_time"]
                    or str(row["nx"]) != str(grid[0]) or str(row["ny"]) != str(grid[1])):
                raise ForecastError("기상청 응답의 발표 시각 또는 격자가 일치하지 않습니다.")
            yield row
        received += len(rows)
        if received == total:
            return
        if received > total:
            break
    raise ForecastError("기상청 응답 건수가 맞지 않습니다.")


def _value(code, raw):
    if type(raw) not in (str, int, float):
        return None
    text = str(raw).strip()
    if code == "PCP":
        if text in ("강수없음", "강수 없음"):
            return text
        if re.fullmatch(r"\d{1,3}(?:\.\d{1,2})?(?:\s*~\s*\d{1,3}(?:\.\d{1,2})?)?(?:\s*mm)?(?:\s*(?:미만|이상))?", text):
            return text
        return None
    if not re.fullmatch(r"-?\d{1,3}(?:\.\d{1,4})?", text):
        return None
    val = float(text)
    if code in ("SKY", "PTY"):
        allowed = (1, 3, 4) if code == "SKY" else (0, 1, 2, 3, 4)
        return int(val) if val in allowed else None
    lo, hi = (-70, 70) if code == "TMP" else (0, 100)
    if not lo <= val <= hi or (code == "POP" and not val.is_integer()):
        return None
    return int(val) if val.is_integer() else val


def hourly_rows(records, hours):
    stamps = {t.strftime("%Y%m%d%H00"): t for t in hours}
    rows = {}
    for record in records:
        key = record["fcstDate"] + record["fcstTime"]
        name = COLUMNS.get(record["category"])
        if key not in stamps or not name:
            continue
        fields = rows.setdefault(key, {})
        if name in fields:
            raise ForecastError("같은 발표의 시간별 예보 항목이 중복되었습니다.")
        fields[name] = _value(record["category"], record.get("fcstValue"))
    result = []
    for key, point in stamps.items():
        fields = rows.get(key, {})
        if not any(fields.get(name) is not None for name in ("temperature", "probability", "precip", "sky")):
            raise NotReady("공개 대상 시간의 예보가 누락되었습니다.")
        result.append({"date":point.date().isoformat(), "hour":point.hour,
                       **{name: fields.get(name) for name in COLUMNS.values()}})
    return result


def collect(grids, key, *, now=None, fetch=None):
    """Publish one consistent run for every site, or fail without replacing the prior run."""
    validate_grids(grids)
    key = read_key(key)
    if fetch is None:
        opener = build_opener(ProxyHandler({}), NoRedirect())

        def fetch(url):
            return _get(opener, url)
    kst = (now or datetime.now(KST)).astimezone(KST)
    hour = kst.replace(minute=0, second=0, microsecond=0)
    until = hour.replace(hour=0) + timedelta(days=3)
    latest = latest_issue(kst)
    for issue in (latest, latest - 3 * HOUR):
        first = max(hour, issue + HOUR)
        hours = [first + n * HOUR for n in range((until - first) // HOUR)]
        try:
            values = {}
            for grid in dict.fromkeys(map(tuple, grids.values())):
                values[grid] = hourly_rows(_rows(key, issue, grid, fetch), hours)
            return {"source":"kma-vilage", "issuedAt":issue.isoformat(),
                    "byStation":{site:values[tuple(grids[site])] for site in sorted(grids)}}
        except NotReady:
            if issue != latest:
                raise
    raise NotReady("유효한 기상청 예보가 없습니다.")


def write_forecast(path, archive):
    """Replace the target only after completely serializing a validated public summary."""
    data = json.dumps(archive, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    temp = None
    try:
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as f:
            temp = Path(f.name)
            f.write(data + "\n")
        os.replace(temp, path)
    finally:
        if temp:
            temp.unlink(missing_ok=True)


def check_service(grids, key):
    """Verify one portal-sized sample without publishing the response."""
    validate_grids(grids)
    issue = latest_issue(datetime.now(KST))
    grid = grids["rda-526821A001"]
    opener = build_opener(ProxyHandler({}), NoRedirect())
    sample = _rows(read_key(key), issue, grid, lambda url: _get(opener,url), size=12, fmt="XML")
    for row in islice(sample, 12):
        if row.get("category") == "TMP" and _value("TMP", row.get("fcstValue")) is not None:
            print("::notice title=KMA::KMA_CHECK_RESULT_00_VALID_TEMPERATURE")
            return
    raise ForecastError("덕진면 예보의 기온값을 확인할 수 없습니다.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--grids", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--check-service", action="store_true")
    args = parser.parse_args()
    try:
        grids = json.loads(args.grids.read_text(encoding="utf-8-sig"))
        if args.check_service:
            check_service(grids, os.environ.get("KMA_SERVICE_KEY", ""))
            return 0
        data = collect(grids, os.environ.get("KMA_SERVICE_KEY", ""))
        write_forecast(args.output, data)
    except ForecastError as exc:
        note = str(exc)
        if os.environ.get("GITHUB_ACTIONS") == "true":
            print("::error title=Forecast update::" + note.replace("%","%25").replace("\n","%0A").replace("\r","%0D"))
        else:
            print("예보 갱신 중단:", note)
        return 1
    except Exception:
        print("예보 응답 형식이나 입출력 파일을 확인하세요. 직전 예보를 유지합니다.")
        return 1
    print("기상청 단기예보", data["issuedAt"], "·", len(grids), "지점")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
