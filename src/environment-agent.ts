import { Agent, callable } from "agents";
import type { Action, EnvState, StepResult, TaskConfig, TrajectoryStep } from "./types";

export interface Env {
  EnvironmentAgent: DurableObjectNamespace<EnvironmentAgent>;
  AI: Ai;
  DB: D1Database;
}

export class EnvironmentAgent extends Agent<Env, EnvState> {
  initialState: EnvState = {
    episode_id: null,
    step: 0,
    max_steps: 20,
    done: false,
    task: null,
  };

  onStart() {
    this.sql`
      CREATE TABLE IF NOT EXISTS trajectory (
        episode_id  TEXT    NOT NULL,
        step        INTEGER NOT NULL,
        action      TEXT    NOT NULL,
        observation TEXT    NOT NULL,
        reward      REAL    NOT NULL,
        done        INTEGER NOT NULL,
        timestamp   INTEGER NOT NULL,
        PRIMARY KEY (episode_id, step)
      )
    `;
  }

  @callable()
  reset(config: TaskConfig): { observation: string; episode_id: string } {
    const episode_id = crypto.randomUUID();
    const max_steps = config.max_steps ?? 20;

    this.setState({
      episode_id,
      step: 0,
      max_steps,
      done: false,
      task: { ...config, episode_id },
    });

    const observation = [
      `Task: ${config.description}`,
      `Available tools: list_records, get_record(id), submit_answer(answer)`,
      `Steps remaining: ${max_steps}`,
    ].join("\n");

    return { observation, episode_id };
  }

  @callable()
  step(action: Action): StepResult {
    const { episode_id, step, max_steps, done, task } = this.state;

    if (!task || !episode_id) {
      return {
        observation: "No active episode. Call reset() first.",
        reward: 0,
        done: true,
        info: { step, max_steps, error: "not_initialized" },
      };
    }

    if (done) {
      return {
        observation: "Episode is already finished.",
        reward: 0,
        done: true,
        info: { step, max_steps },
      };
    }

    let observation = "";
    let reward = 0;
    let isDone = false;

    switch (action.tool) {
      case "list_records": {
        const ids = Object.keys(task.records);
        observation = `Record IDs: ${ids.join(", ")}`;
        break;
      }

      case "get_record": {
        const record = task.records[action.args.id];
        if (record === undefined) {
          observation = `No record found with id "${action.args.id}".`;
        } else {
          observation = `Record "${action.args.id}": ${JSON.stringify(record)}`;
        }
        break;
      }

      case "submit_answer": {
        const correct =
          action.args.answer.trim().toLowerCase() ===
          task.target_answer.trim().toLowerCase();
        reward = correct ? 1.0 : 0.0;
        isDone = true;
        observation = correct
          ? `Correct! "${action.args.answer}" is the right answer.`
          : `Incorrect. "${action.args.answer}" is not the right answer.`;
        break;
      }

      default: {
        observation = `Unknown tool. Available: list_records, get_record, submit_answer`;
      }
    }

    const newStep = step + 1;

    if (!isDone && newStep >= max_steps) {
      isDone = true;
      observation += ` (max steps reached — episode ended)`;
    }

    this.setState({ ...this.state, step: newStep, done: isDone });

    this.sql`
      INSERT INTO trajectory (episode_id, step, action, observation, reward, done, timestamp)
      VALUES (
        ${episode_id},
        ${newStep},
        ${JSON.stringify(action)},
        ${observation},
        ${reward},
        ${isDone ? 1 : 0},
        ${Date.now()}
      )
    `;

    return {
      observation,
      reward,
      done: isDone,
      info: { step: newStep, max_steps },
    };
  }

  @callable()
  getTrajectory(): TrajectoryStep[] {
    const { episode_id } = this.state;
    if (!episode_id) return [];

    type Row = {
      step: number;
      action: string;
      observation: string;
      reward: number;
      done: number;
      timestamp: number;
    };

    const rows = this.sql<Row>`
      SELECT step, action, observation, reward, done, timestamp
      FROM trajectory
      WHERE episode_id = ${episode_id}
      ORDER BY step ASC
    `;

    return [...rows].map((r) => ({
      step: r.step,
      action: JSON.parse(r.action) as Action,
      observation: r.observation,
      reward: r.reward,
      done: r.done === 1,
      timestamp: r.timestamp,
    }));
  }

  @callable()
  getStatus(): EnvState {
    return this.state;
  }

  @callable()
  exampleTask(): TaskConfig {
    return {
      description:
        "Find the name of the employee with the highest salary and submit it as your answer.",
      records: {
        "emp-1": { name: "Alice", department: "Engineering", salary: 95000 },
        "emp-2": { name: "Bob", department: "Marketing", salary: 72000 },
        "emp-3": { name: "Carol", department: "Engineering", salary: 110000 },
        "emp-4": { name: "Dave", department: "Sales", salary: 68000 },
        "emp-5": { name: "Eve", department: "Engineering", salary: 105000 },
      },
      target_answer: "Carol",
      max_steps: 15,
    };
  }
}
