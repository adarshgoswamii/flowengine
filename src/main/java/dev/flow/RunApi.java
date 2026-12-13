package dev.flow;

import java.net.URI;
import java.util.List;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/runs")
class RunApi {
    record TaskState(long id, String name, String state) {}
    record Run(UUID id, List<TaskState> tasks) {}

    private final JdbcTemplate db;

    RunApi(JdbcTemplate db) {
        this.db = db;
    }

    @GetMapping
    public List<UUID> recent() {
        return db.queryForList("select id from workflow_run order by created_at desc, id limit 20", UUID.class);
    }

    @PostMapping
    @Transactional
    public ResponseEntity<Run> create(@RequestBody Workflow workflow) {
        workflow.validate();
        UUID id = UUID.randomUUID();
        db.update("insert into workflow_run(id) values (?)", id);
        db.batchUpdate("insert into run_task(run_id, task_id, name) values (?, ?, ?)",
                workflow.tasks().stream().map(t -> new Object[]{id, t.id(), t.name().strip()}).toList());
        if (!workflow.dependencies().isEmpty()) {
            db.batchUpdate("insert into requirement(run_id, task_id, prerequisite) values (?, ?, ?)",
                    workflow.dependencies().stream().map(e -> new Object[]{id, e.after(), e.before()}).toList());
        }
        return ResponseEntity.created(URI.create("/runs/" + id)).body(read(id));
    }

    @GetMapping("/{id}")
    public Run read(@PathVariable UUID id) {
        List<TaskState> tasks = db.query("""
                select t.task_id, t.name,
                    case when t.done then 'DONE'
                         when exists (
                             select 1 from requirement r
                             join run_task p on p.run_id = r.run_id and p.task_id = r.prerequisite
                             where r.run_id = t.run_id and r.task_id = t.task_id and not p.done
                         ) then 'BLOCKED'
                         else 'READY' end as task_state
                from run_task t where t.run_id = ? order by t.task_id
                """, (rs, row) -> new TaskState(rs.getLong(1), rs.getString(2), rs.getString(3)), id);
        if (tasks.isEmpty()) throw missing();
        return new Run(id, tasks);
    }

    @PutMapping("/{id}/tasks/{taskId}/completion")
    @Transactional
    public Run complete(@PathVariable UUID id, @PathVariable long taskId) {
        // Serialize transitions for a single run. Other runs can advance independently.
        if (db.queryForList("select id from workflow_run where id = ? for update", id).isEmpty()) {
            throw missing();
        }
        Run run = read(id);
        TaskState task = run.tasks.stream().filter(t -> t.id == taskId).findFirst().orElseThrow(RunApi::missing);
        if (task.state.equals("DONE")) return run;
        if (task.state.equals("BLOCKED")) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Complete the prerequisites first.");
        }
        db.update("update run_task set done = true where run_id = ? and task_id = ?", id, taskId);
        return read(id);
    }

    private static ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "Run or task not found.");
    }
}
