import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { StrategyDefinition, StrategyEngineService } from '../intelligence/strategy-engine.service';
import type { ReplayInput, ReplayOutput } from './strategy-replay.service';

/** What the thread is given: the request, and the strategies this service has loaded. */
export interface ReplayJob {
  strategies: StrategyDefinition[];
  input: ReplayInput;
}

export type ReplayAnswer = { output: ReplayOutput } | { error: string };

/**
 * Runs a replay on its own thread.
 *
 * A replay is seconds of unbroken arithmetic. Run in the service's own thread,
 * it held up everything else Sentinel does: the watch sweep, the paper-execution
 * evaluation and every request waited until the backtest was over.
 *
 * The thread is started per replay and ends with it. The api runs one backtest
 * at a time, and starting a thread is small beside walking the bars.
 */
@Injectable()
export class ReplayRunnerService implements OnModuleDestroy {
  private readonly workers = new Set<Worker>();

  constructor(private readonly strategies: StrategyEngineService) {}

  run(input: ReplayInput): Promise<ReplayOutput> {
    const job: ReplayJob = { strategies: this.strategies.getStrategies(), input };
    return new Promise((resolve, reject) => {
      const worker = startWorker(job);
      this.workers.add(worker);
      worker.once('message', (answer: ReplayAnswer) => {
        if ('error' in answer) reject(new Error(answer.error));
        else resolve(answer.output);
      });
      worker.once('error', reject);
      // Always the last event. After an answer this changes nothing; without
      // one, the caller is told instead of waiting for its timeout.
      worker.once('exit', () => {
        this.workers.delete(worker);
        reject(new Error('The backtest replay was stopped before it finished.'));
      });
    });
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([...this.workers].map((w) => w.terminate()));
  }
}

/** The built service runs JavaScript; the tests and scripts run this source, which ts-node loads. */
function startWorker(job: ReplayJob): Worker {
  return __filename.endsWith('.ts')
    ? new Worker(join(__dirname, 'replay.worker.ts'), {
        workerData: job,
        execArgv: ['--require', 'ts-node/register/transpile-only'],
      })
    : new Worker(join(__dirname, 'replay.worker.js'), { workerData: job });
}
