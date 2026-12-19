#!/bin/sh
# Starts Bookshelf in the background. "sh start.sh stop" stops it.
cd "$(dirname "$0")" || exit 1
PIDFILE=bookshelf.pid

if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
  kill "$(cat "$PIDFILE")" && echo "Stopped the running Bookshelf."
  sleep 1
fi
rm -f "$PIDFILE"
[ "$1" = "stop" ] && exit 0

command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock

nohup node server/server.js > bookshelf.log 2>&1 &
echo $! > "$PIDFILE"
sleep 1.5
cat bookshelf.log
