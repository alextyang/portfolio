#!/bin/sh
set +x
set -eu

env_file=/etc/portfolio/secrets/visits.env
if [ ! -r "$env_file" ]; then
  printf '%s\n' 'visits cleanup: cannot read /etc/portfolio/secrets/visits.env' >&2
  exit 1
fi

database_url=
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in
    DATABASE_URL=*) database_url=${line#DATABASE_URL=}; break ;;
  esac
done < "$env_file"
if [ -z "$database_url" ]; then
  printf '%s\n' 'visits cleanup: DATABASE_URL is missing from visits.env' >&2
  exit 1
fi
case "$database_url" in
  postgresql://*:*@*:*/*) ;;
  *) printf '%s\n' 'visits cleanup: DATABASE_URL must use postgresql://USER:PASSWORD@HOST:PORT/DB' >&2; exit 1 ;;
esac

connection=${database_url#postgresql://}
db_user=${connection%%:*}
connection=${connection#*:}
PGPASSWORD=${connection%%@*}
connection=${connection#*@}
db_host=${connection%%:*}
connection=${connection#*:}
db_port=${connection%%/*}
db_name=${connection#*/}
export PGPASSWORD
unset database_url connection line

CDPATH='' cd -P "$(dirname "$0")"
exec psql -X -v ON_ERROR_STOP=1 -h "$db_host" -p "$db_port" -U "$db_user" -d "$db_name" -f cleanup.sql
