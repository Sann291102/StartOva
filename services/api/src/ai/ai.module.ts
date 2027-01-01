import { Module } from '@nestjs/common';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { FootprintModule } from '../footprint/footprint.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { NewsModule } from '../news/news.module';
import { PrismaModule } from '../prisma/prisma.module';
import { ResearchModule } from '../research/research.module';
import { SimModule } from '../sim/sim.module';
import { WorkstationModule } from '../workstation/workstation.module';
import { AiController } from './ai.controller';
import { ComplianceGate } from './compliance/compliance.gate';
import { ConversationService } from './conversation/conversation.service';
import { HybridKnowledgeService } from './knowledge/hybrid-knowledge.service';
import { MarketContextService } from './market/market-context.service';
import { OrchestratorService } from './orchestrator/orchestrator.service';
import { ResearchCoordinatorService } from './orchestrator/research-coordinator';
import { ModelChoiceService } from './models/model-choice.service';
import { PersonaService } from './persona/persona.service';
import { TaraToolsService } from './tools/tara-tools.service';

/**
 * StartOva AI — the assistant's runtime inside `services/api`.
 *
 * Composes `@startova/ai-core` primitives with user identity, conversation
 * storage, the 15-tool scoped read registry (`TaraToolsService`), and
 * customer-safe hybrid RAG (`HybridKnowledgeService`).
 *
 * `PersonaService` and `ComplianceGate` are exported because `AuthModule` and
 * `AssistantModule` consume them.
 */
@Module({
  // SimModule for MarketPriceService: live prices from the OMS bridge.
  // WorkstationModule, ResearchModule, NewsModule, EntitlementsModule:
  // reused read-only by TaraToolsService (zero duplicated market logic).
  imports: [
    PrismaModule,
    MarketDataModule,
    FootprintModule,
    SimModule,
    WorkstationModule,
    ResearchModule,
    NewsModule,
    EntitlementsModule,
  ],
  controllers: [AiController],
  providers: [
    ComplianceGate,
    PersonaService,
    ConversationService,
    MarketContextService,
    HybridKnowledgeService,
    TaraToolsService,
    ResearchCoordinatorService,
    ModelChoiceService,
    OrchestratorService,
  ],
  exports: [PersonaService, ComplianceGate, HybridKnowledgeService, TaraToolsService, ResearchCoordinatorService],
})
export class AiModule {}
