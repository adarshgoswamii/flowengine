create table if not exists workflow_run (
    id uuid primary key
);

create table if not exists run_task (
    run_id uuid references workflow_run(id) on delete cascade,
    task_id bigint not null,
    name varchar(60) not null,
    done boolean not null default false,
    primary key (run_id, task_id)
);

create table if not exists requirement (
    run_id uuid not null,
    task_id bigint not null,
    prerequisite bigint not null,
    primary key (run_id, task_id, prerequisite),
    foreign key (run_id, task_id) references run_task(run_id, task_id) on delete cascade,
    foreign key (run_id, prerequisite) references run_task(run_id, task_id) on delete cascade,
    check (task_id <> prerequisite)
);
