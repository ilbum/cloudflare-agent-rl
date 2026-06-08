export type Record_ = { [field: string]: string | number };

export type Action =
  | { tool: "list_records" }
  | { tool: "get_record"; args: { id: string } }
  | { tool: "submit_answer"; args: { answer: string } };

export type StepResult = {
  observation: string;
  reward: number;
  done: boolean;
  info: {
    step: number;
    max_steps: number;
    error?: string;
  };
};

export type TrajectoryStep = {
  step: number;
  action: Action;
  observation: string;
  reward: number;
  done: boolean;
  timestamp: number;
};

export type TaskConfig = {
  description: string;
  records: { [id: string]: Record_ };
  target_answer: string;
  max_steps?: number;
};

export type EnvState = {
  episode_id: string | null;
  step: number;
  max_steps: number;
  done: boolean;
  task: (TaskConfig & { episode_id: string }) | null;
};
