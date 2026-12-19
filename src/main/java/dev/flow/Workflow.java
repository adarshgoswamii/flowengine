package dev.flow;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

record Workflow(List<Task> tasks, List<Edge> dependencies) {
    record Task(long id, String name) {
        Task {
            if (name != null) {
                int start = 0;
                int end = name.length();
                while (start < end && isPadding(name.charAt(start))) start++;
                while (end > start && isPadding(name.charAt(end - 1))) end--;
                name = name.substring(start, end);
            }
        }

        // Match the planner's Unicode spacing rules while retaining controls for rejection.
        private static boolean isPadding(char ch) {
            return Character.isSpaceChar(ch) || ch == '\ufeff';
        }
    }
    record Edge(long before, long after) {}

    void validate() {
        if (tasks == null || tasks.isEmpty() || tasks.size() > 50
                || dependencies == null || dependencies.size() > 200) {
            throw invalid("Provide 1–50 tasks and a list of up to 200 dependencies.");
        }

        var names = new HashSet<String>();
        var remaining = new HashMap<Long, Integer>();
        var children = new HashMap<Long, List<Long>>();
        for (Task task : tasks) {
            if (task == null || task.id < 1 || task.id > 9_007_199_254_740_991L
                    || task.name == null || task.name.isBlank() || task.name.length() > 60
                    || task.name.codePoints().anyMatch(cp -> Character.isISOControl(cp)
                            || Character.getType(cp) == Character.SURROGATE)) {
                throw invalid("Each task needs a positive safe integer ID and a name of 1–60 characters.");
            }
            if (remaining.put(task.id, 0) != null || !names.add(task.name.toLowerCase(Locale.ROOT))) {
                throw invalid("Task IDs and names must be unique.");
            }
            children.put(task.id, new ArrayList<>());
        }

        var edges = new HashSet<Edge>();
        for (Edge edge : dependencies) {
            if (edge == null || !remaining.containsKey(edge.before) || !remaining.containsKey(edge.after)
                    || edge.before == edge.after || !edges.add(edge)) {
                throw invalid("Dependencies must be unique and connect two different tasks in this run.");
            }
            children.get(edge.before).add(edge.after);
            remaining.merge(edge.after, 1, Integer::sum);
        }

        // Kahn's algorithm rejects cycles even when a separate component can run.
        var ready = new ArrayDeque<Long>();
        remaining.forEach((id, count) -> { if (count == 0) ready.add(id); });
        int visited = 0;
        while (!ready.isEmpty()) {
            visited++;
            for (long child : children.get(ready.remove())) {
                if (remaining.merge(child, -1, Integer::sum) == 0) ready.add(child);
            }
        }
        if (visited != tasks.size()) throw invalid("The workflow contains a dependency cycle.");
    }

    private static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
