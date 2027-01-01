import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AuthModule } from '../auth/auth.module';
import { BacktestModule } from '../backtest/backtest.module';
import { AgentCardsController, AgentConnectController, AgentConnectSwitch, AgentMcpController } from './agent-connect.controller';
import { AgentConnectService } from './agent-connect.service';
import { AgentToolsService } from './agent-tools.service';

/** A person's own AI program, let in with their StartOva sign-in. It can look and test, and nothing else. */
@Module({
  imports: [AuthModule, AiModule, BacktestModule],
  controllers: [AgentCardsController, AgentConnectController, AgentMcpController],
  providers: [AgentConnectSwitch, AgentConnectService, AgentToolsService],
})
export class AgentConnectModule {}
