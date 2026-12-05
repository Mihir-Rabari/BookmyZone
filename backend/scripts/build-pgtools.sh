#!/usr/bin/env bash
# Builds pg_dump/pg_restore 17 from source for sandboxes that cannot install PostgreSQL client packages
# (the npm embedded-postgres binaries ship only initdb/pg_ctl/postgres). Output: $OUT/pg_dump, pg_restore, libpq.so.5.
# Needs gcc, make, perl, bison, m4 and flex (flex is built from source here when missing, with a FindBin stub for minimal perls).
# Use afterwards: PG_BIN_DIR=$OUT npm run test:integration
set -euo pipefail
OUT="${OUT:-/projects/sandbox/.bmz-tools/pg17bin}"
WORK="${WORK:-$(dirname "$OUT")/pg-build}"
mkdir -p "$WORK" "$OUT"
cd "$WORK"
[ -f pg17.tgz ] || curl -fsSL -o pg17.tgz https://ftp.postgresql.org/pub/source/v17.5/postgresql-17.5.tar.gz
[ -d postgresql-17.5 ] || tar xzf pg17.tgz
if ! command -v flex >/dev/null; then
  [ -f flex.tgz ] || curl -fsSL -L -o flex.tgz https://github.com/westes/flex/releases/download/v2.6.4/flex-2.6.4.tar.gz
  [ -d flex-2.6.4 ] || tar xzf flex.tgz
  (cd flex-2.6.4 && ./configure --prefix="$WORK/flexroot" --disable-nls >/dev/null && make -s -j4 && make -s install >/dev/null)
  export PATH="$WORK/flexroot/bin:$PATH"
fi
if ! perl -MFindBin -e1 2>/dev/null; then
  mkdir -p "$WORK/perllib"
  printf 'package FindBin;\nuse File::Basename; use Cwd "abs_path";\nour ($Bin,$RealBin,$Script,$RealScript);\n$RealBin = $Bin = dirname(abs_path($0)); $RealScript = $Script = basename($0);\n1;\n' > "$WORK/perllib/FindBin.pm"
  export PERL5LIB="$WORK/perllib"
fi
cd postgresql-17.5
./configure --prefix="$WORK/install" --without-readline --without-icu --without-zlib --without-openssl >/dev/null
for d in src/port src/common src/interfaces/libpq src/fe_utils src/bin/pg_dump; do make -s -C "$d" -j4; done
cp src/bin/pg_dump/pg_dump src/bin/pg_dump/pg_restore "$OUT/"
cp -a src/interfaces/libpq/libpq.so* "$OUT/"
LD_LIBRARY_PATH="$OUT" "$OUT/pg_dump" --version
