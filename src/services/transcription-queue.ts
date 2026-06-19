type QueueTask<T> = () => Promise<T>;

export type EnqueuedTask<T> = {
  position: number;
  started: Promise<void>;
  result: Promise<T>;
};

let queueTail: Promise<void> = Promise.resolve();
let pendingTasks = 0;

export function enqueueTranscriptionTask<T>(
  task: QueueTask<T>,
): EnqueuedTask<T> {
  pendingTasks += 1;
  const position = pendingTasks;

  let resolveStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    resolveStarted = resolve;
  });

  const runTask = async (): Promise<T> => {
    resolveStarted();

    try {
      return await task();
    } finally {
      pendingTasks = Math.max(0, pendingTasks - 1);
    }
  };

  const result = queueTail.then(runTask, runTask);
  queueTail = result.then(
    () => undefined,
    () => undefined,
  );

  return {
    position,
    started,
    result,
  };
}
