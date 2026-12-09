#!/usr/bin/env bash
# Host-side simulation of the sleep engine's bed-exit logic (Sleep.ino, fw 2.6.0).
# Needs only g++. Builds Sleep.ino against a tiny Arduino stub and runs scenarios:
#   bash firmware/test/run_bed_exit_sim.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
src="$here/../sleeplamp"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cp "$src/Sleep.ino" "$tmp/Sleep.cpp"
cp "$src/config.h" "$tmp/"
python3 - "$src/types.h" "$tmp/types.h" <<'PY'
import sys
src = open(sys.argv[1]).read()
def grab(name):
    i = src.index('struct ' + name + ' {'); return src[i:src.index('};', i) + 2]
structs = '\n'.join(grab(n) for n in ['SensorData', 'SleepLive', 'NightReport', 'DevSettings'])
open(sys.argv[2], 'w').write('''#pragma once
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cstdarg>
#include <algorithm>
#include "config.h"
using std::min; using std::max;
template<class T> T constrain(T v, T a, T b){ return v<a?a:(v>b?b:v); }
#define F(x) x
extern uint32_t g_ms; inline uint32_t millis(){ return g_ms; }
struct Log { bool quiet=false; void println(const char* s){ if(!quiet) printf("%s\\n", s);} void printf(const char* f,...){ if(quiet) return; va_list a; va_start(a,f); vprintf(f,a); va_end(a);} };
extern Log LOG;
''' + structs + '''
extern DevSettings g_set; extern volatile bool g_endSession;
uint32_t nowEpoch();
''')
PY
g++ -std=c++17 -Wall -Wno-unused-variable -I"$tmp" "$tmp/Sleep.cpp" "$here/bed_exit_sim.cpp" -o "$tmp/sim"
"$tmp/sim"
