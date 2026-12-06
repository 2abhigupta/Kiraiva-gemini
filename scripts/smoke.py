import argparse
import json
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("url")
    args = parser.parse_args()
    base = args.url.rstrip("/")
    results = {}
    for path in ("/", "/manifest.webmanifest", "/api/v1/health", "/api/v1/ready", "/api/v1/config"):
        with urlopen(base + path, timeout=20) as response:
            assert response.status == 200, path
            results[path] = response.status
            if path.endswith("/config"):
                config = json.load(response)
    if config["auth_required"]:
        try:
            urlopen(Request(base + "/api/v1/notes"), timeout=10).close()
        except HTTPError as error:
            assert error.code == 401, error.code
            results["anonymous request without a token"] = 401
        else:
            raise RuntimeError("Protected notes were readable without a Firebase token")
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
