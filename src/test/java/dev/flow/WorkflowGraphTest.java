package dev.flow;

import java.util.ArrayList;
import java.util.List;
import java.util.stream.LongStream;

import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.*;

class WorkflowGraphTest {
    private List<Workflow.Task> tasks(int count) {
        return LongStream.rangeClosed(1, count)
                .mapToObj(id -> new Workflow.Task(id, "Task " + id)).toList();
    }

    @Test
    void rejectsACycleEvenWhenAnotherComponentCanFinish() {
        var graph = new Workflow(tasks(5), List.of(new Workflow.Edge(1, 2),
                new Workflow.Edge(3, 4), new Workflow.Edge(4, 5), new Workflow.Edge(5, 3)));
        var error = assertThrows(ResponseStatusException.class, graph::validate);
        assertEquals(400, error.getStatusCode().value());
        assertTrue(error.getReason().contains("cycle"));
    }

    @Test
    void acceptsFullCapacityAndRejectsOneExtraTaskOrDependency() {
        var edges = new ArrayList<Workflow.Edge>();
        for (long source = 1; source <= 10; source++) {
            for (long target = 11; target <= 30; target++) {
                edges.add(new Workflow.Edge(source, target));
            }
        }
        new Workflow(tasks(50), edges).validate();
        assertThrows(ResponseStatusException.class, () -> new Workflow(tasks(51), edges).validate());
        edges.add(new Workflow.Edge(30, 31));
        assertThrows(ResponseStatusException.class, () -> new Workflow(tasks(50), edges).validate());
    }
}
