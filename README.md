# FlowEngine

A dependency-driven workflow orchestration project.

## Architecture direction
Java and Spring Boot for orchestration, PostgreSQL for durable workflow state, RabbitMQ for task delivery, gRPC for worker communication and Docker for local infrastructure.

## Delivery milestones
1. Validate directed acyclic workflow graphs and compute execution stages.
2. Implement task scheduling and persistent execution state.
3. Add workers, retry policies and idempotency.
4. Test failure recovery and document performance measurements.

This repository is at the design stage. Distributed execution and fault-tolerance features are not yet verified. A browser prototype will be labeled separately from the distributed runtime.
