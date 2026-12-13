# Local workflow API benchmark

This is a short, authenticated loopback test of the Spring Boot application and PostgreSQL. Each request reads and validates the returned JSON, including task state. The script stops on a bad response or a five-second timeout.

## One measured run

On 13 December 2026, the API at revision [5b15fe6](https://github.com/adarshgoswamii/flowengine/tree/5b15fe6c9bf953de2f7c4e7a248d99cd38d29dda) completed all 800 measured requests. Each workflow had four tasks and four dependencies.

| Operation | Concurrent requests | Requests | Median (ms) | p95 (ms) | Requests/s |
| --- | ---: | ---: | ---: | ---: | ---: |
| Create workflow | 1 | 100 | 5.66 | 7.73 | 169.2 |
| Complete first task | 1 | 100 | 4.18 | 5.82 | 219.5 |
| Read progress | 1 | 300 | 2.12 | 4.00 | 417.9 |
| Read progress | 4 | 300 | 1.97 | 4.02 | 1,627.0 |

The client and server shared a Linux sandbox. OpenJDK 21.0.13.1 ran with two active processors and a 320 MiB maximum heap. PostgreSQL 17.12 used a fresh database with 16 MiB shared buffers and 15 maximum connections. Node 24.24.0 used one session. Login and 20 warm-up cycles of create, complete and read were excluded. Timings use the client clock and nearest-rank percentiles. Reads cycle through the same 100 IDs. Each client sends its next request as soon as the previous response is validated.

The four-client read phase lasted less than a second. These results describe a warm, small dataset on one machine. They do not establish sustained capacity, production latency or performance across multiple users. Docker defaults, machine load and JVM warm-up can change the results.

## Reproduce the workload

Use a **disposable database**. The script creates 120 sample runs and leaves them in the database for inspection. Stop any existing application on port 8080 first. Use a fresh checkout, Docker Compose, Node 24 and a POSIX shell with OpenSSL.

```sh
export FLOW_PASSWORD="$(openssl rand -hex 24)"
export DB_PASSWORD="$(openssl rand -hex 24)"
docker compose -p flow-bench up --build -d
curl --retry 20 --retry-delay 2 --retry-all-errors -fsS http://127.0.0.1:8080/health
FLOW_BENCHMARK=disposable node benchmarks/runs.mjs
docker compose -p flow-bench down
```

The dedicated Compose project keeps its volume after shutdown. For a fresh rerun, use a new project name and matching commands. The [script](runs.mjs) targets only 127.0.0.1 on port 8080. [Recorded JSON lines](sample.jsonl) contain the original measurements.
