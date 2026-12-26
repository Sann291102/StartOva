import 'reflect-metadata';
import { parentPort, workerData } from 'node:worker_threads';
import { StrategyEngineService } from '../intelligence/strategy-engine.service';
import type { ReplayAnswer, ReplayJob } from './replay-runner.service';
import { StrategyReplayService } from './strategy-replay.service';

/** The thread `ReplayRunnerService` starts: one replay, one answer, then it ends. */
function answer({ strategies, input }: ReplayJob): ReplayAnswer {
  try {
    return { output: new StrategyReplayService(StrategyEngineService.withStrategies(strategies)).replay(input) };
  } catch (err) {
    return { error: (err as Error).message };
  }
}

parentPort?.postMessage(answer(workerData as ReplayJob));
