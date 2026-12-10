import base64
import hashlib
import json
import mimetypes
import os
from pathlib import Path
import subprocess
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree

ACCOUNT = os.environ.get("YANDEX_ACCOUNT_ID")
BUCKET = "https://storage.yandexcloud.net/kmz-zakaz/"
AUDIENCE = "https://github.com/poggorniiorg-ui/kmz-zakaz"
PRIVACY_URL = "https://poggorniiorg-ui.github.io/privacy/"
XML = {"s3": "http://s3.amazonaws.com/doc/2006-03-01/"}
ENTRY_PAGES = {"404.html", "index.html"}
CONTENT_TYPES = {
    ".apk": "application/vnd.android.package-archive",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".zip": "application/zip",
}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


http = build_opener(NoRedirect)


def request(url, label, *, method="GET", data=None, headers=None):
    for attempt in range(3):
        try:
            req = Request(url, data=data, headers=headers or {}, method=method)
            with http.open(req, timeout=40) as response:
                return response.read()
        except HTTPError as error:
            if error.code not in (408, 429, 500, 502, 503, 504) or attempt == 2:
                detail = error.read(1000).decode("utf-8", "replace")
                if label == "Yandex token exchange":
                    try:
                        detail = str(json.loads(detail).get("error", ""))
                    except (ValueError, AttributeError):
                        detail = ""
                elif label == "GitHub identity":
                    detail = ""
                raise RuntimeError(f"{label}: HTTP {error.code} {detail}") from None
        except (URLError, TimeoutError) as error:
            if attempt == 2:
                raise RuntimeError(f"{label}: {error.reason if isinstance(error, URLError) else 'timeout'}") from None
        time.sleep(attempt + 1)


def yandex_token():
    github_jwt = json.loads(request(
        os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"] + "&" + urlencode({"audience": AUDIENCE}),
        "GitHub identity",
        headers={"Authorization": f"Bearer {os.environ['ACTIONS_ID_TOKEN_REQUEST_TOKEN']}"},
    ))["value"]
    form = urlencode({
        "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
        "requested_token_type": "urn:ietf:params:oauth:token-type:access_token",
        "subject_token_type": "urn:ietf:params:oauth:token-type:id_token",
        "audience": ACCOUNT,
        "subject_token": github_jwt,
    })
    return json.loads(request(
        "https://auth.yandex.cloud/oauth/token", "Yandex token exchange", method="POST",
        data=form.encode(), headers={"Content-Type": "application/x-www-form-urlencoded"},
    ))["access_token"]


def site_files():
    tracked = subprocess.check_output(["git", "ls-files", "-z"]).decode().split("\0")
    files = {}
    for key in tracked:
        if not key or key.startswith(".github/"):
            continue
        path = Path(key)
        if path.is_symlink() or not path.is_file():
            raise RuntimeError(f"Expected a regular site file: {key}")
        files[key] = path.read_bytes()
    for key in ("index.html", "404.html", "catalog-update.json", "stock.js", "stop.json"):
        if not files.get(key):
            raise RuntimeError(f"Incomplete site checkout: {key}")
    # The original site links to the policy in the account's root Pages site.
    privacy = request(PRIVACY_URL, "Public privacy policy")
    if b"<html" not in privacy.lower():
        raise RuntimeError("The privacy policy did not return HTML")
    files.setdefault("privacy/index.html", privacy)
    return files


def list_objects(auth):
    params = {"list-type": "2"}
    objects = {}
    while True:
        xml = ElementTree.fromstring(request(
            f"{BUCKET}?{urlencode(params)}", "List Yandex site files", headers=auth
        ))
        if xml.findtext("s3:Name", namespaces=XML) != "kmz-zakaz":
            raise RuntimeError("Unexpected Yandex object listing")
        for item in xml.findall("s3:Contents", XML):
            key = item.findtext("s3:Key", namespaces=XML)
            etag = item.findtext("s3:ETag", namespaces=XML)
            size = item.findtext("s3:Size", namespaces=XML)
            objects[key] = (int(size), etag.strip('"'))
        if xml.findtext("s3:IsTruncated", namespaces=XML) != "true":
            return objects
        token = xml.findtext("s3:NextContinuationToken", namespaces=XML)
        if not token or token == params.get("continuation-token"):
            raise RuntimeError("Incomplete Yandex object listing")
        params["continuation-token"] = token


def sync():
    files = site_files()
    auth = {"Authorization": f"Bearer {yandex_token()}"}
    before = list_objects(auth)
    expected = {
        key: (len(data), hashlib.md5(data, usedforsecurity=False).hexdigest())
        for key, data in files.items()
    }
    changes = {key for key in expected if before.get(key) != expected[key]}
    # Upload the files the entry pages need before publishing the entry pages.
    for key in sorted(changes, key=lambda key: (key in ENTRY_PAGES, key)):
        data = files[key]
        digest = base64.b64encode(bytes.fromhex(expected[key][1])).decode()
        mime = CONTENT_TYPES.get(Path(key).suffix.lower()) or (
            mimetypes.guess_type(key)[0] or "application/octet-stream"
        )
        request(BUCKET + quote(key), f"Upload {key}", method="PUT", data=data, headers={
            **auth, "Content-MD5": digest, "Content-Type": mime,
        })
        print(f"Updated {key}", flush=True)

    # Remove superseded paths only after every upload has succeeded.
    removed = before.keys() - expected.keys()
    for key in sorted(removed):
        request(BUCKET + quote(key), f"Remove {key}", method="DELETE", headers=auth)
        print(f"Removed {key}", flush=True)

    actual = list_objects(auth)
    if actual != expected:
        mismatch = sorted(key for key in actual.keys() | expected.keys() if actual.get(key) != expected.get(key))
        raise RuntimeError(f"Yandex files differ after synchronization: {mismatch}")
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    print(f"Verified {len(expected)} files against {commit}: {len(changes)} updated, {len(removed)} removed")


if __name__ == "__main__":
    sync()
