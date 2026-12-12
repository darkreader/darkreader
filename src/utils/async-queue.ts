export type Task = () => void;

const MAX_FRAME_DURATION = 1000 / 60;

export default class AsyncQueue {
    private queue: Task[] = [];
    private timerId: number | null = null;

    addTask(task: Task): void {
        this.queue.push(task);
        this.scheduleFrame();
    }

    stop(): void {
        if (this.timerId !== null) {
            cancelAnimationFrame(this.timerId);
            this.timerId = null;
        }
        this.queue = [];
    }

    private scheduleFrame(): void {
        if (this.timerId !== null) {
            return;
        }
        this.timerId = requestAnimationFrame(() => {
            this.timerId = null;
            const start = Date.now();
            try {
                let cb: Task | undefined;
                while ((cb = this.queue.shift())) {
                    cb();
                    if (Date.now() - start >= MAX_FRAME_DURATION) {
                        break;
                    }
                }
            } finally {
                if (this.queue.length > 0) {
                    this.scheduleFrame();
                }
            }
        });
    }
}
