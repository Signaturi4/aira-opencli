#!/bin/sh
# BROWSER hook for Google's colab-mcp (github.com/googlecolab/colab-mcp).
#
# colab-mcp's `open_colab_browser_connection` calls Python's
# webbrowser.open_new(<colab url>#mcpProxyToken=…&mcpProxyPort=…), which would
# open the default browser in front of the owner. Python honours $BROWSER, so
# registering this script hands the URL to `opencli colab open` instead: the
# notebook opens in opencli's background adapter window and Chrome is not raised.
#
#   claude mcp add colab-mcp -e BROWSER="$PWD/scripts/colab-browser-open.sh" \
#     -e OPENCLI_PROFILE=<chrome-profile-id> -- uvx git+https://github.com/googlecolab/colab-mcp
#
# Env: OPENCLI_BIN (default `opencli`), OPENCLI_PROFILE (Chrome profile id),
# OPENCLI_COLAB_LOG (default ~/.opencli/colab-open.log).
url="$1"
case "$url" in
  https://colab.research.google.com/*|https://colab.google.com/*) ;;
  *) echo "colab-browser-open: refusing non-Colab URL" >&2; exit 2 ;;
esac
log="${OPENCLI_COLAB_LOG:-$HOME/.opencli/colab-open.log}"
mkdir -p "$(dirname "$log")"
bin="${OPENCLI_BIN:-opencli}"
set --
[ -n "$OPENCLI_PROFILE" ] && set -- --profile "$OPENCLI_PROFILE"
# Log without the token (fragment) so the log never holds the bridge secret.
printf '%s open %s\n' "$(date -u +%FT%TZ)" "${url%%#*}" >>"$log"
# Detach: webbrowser waits only for the spawn; the open runs on its own.
nohup $bin "$@" colab open "$url" -f json >>"$log" 2>&1 &
exit 0
