import AsyncQueue from '../../../src/utils/async-queue';

describe('AsyncQueue', () => {
    const frames = new Map<number, FrameRequestCallback>();
    let nextId: number;
    beforeEach(() => {
        frames.clear();
        nextId = 0;
        Object.defineProperty(globalThis, 'requestAnimationFrame', {configurable: true, value: (callback: FrameRequestCallback) => {
            const id = nextId++;
            frames.set(id, callback);
            return id;
        }});
        Object.defineProperty(globalThis, 'cancelAnimationFrame', {configurable: true, value: (id: number) => frames.delete(id)});
    });
    afterEach(() => {
        Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
        Reflect.deleteProperty(globalThis, 'cancelAnimationFrame');
    });
    function runFrame() {
        const [id, callback] = frames.entries().next().value!;
        frames.delete(id);
        callback(0);
    }
    it('does not schedule duplicate frames when the browser returns ID zero', () => {
        const queue = new AsyncQueue();
        const task = jest.fn();
        queue.addTask(task);
        queue.addTask(task);
        expect(frames.size).toBe(1);
        runFrame();
        expect(task).toHaveBeenCalledTimes(2);
        expect(frames.size).toBe(0);
    });
    it('preserves remaining work after a task throws without hiding the error', () => {
        const queue = new AsyncQueue();
        const task = jest.fn();
        queue.addTask(() => {
            throw new Error('failed task');
        });
        queue.addTask(task);
        expect(runFrame).toThrow('failed task');
        expect(frames.size).toBe(1);
        runFrame();
        expect(task).toHaveBeenCalledTimes(1);
    });
});
