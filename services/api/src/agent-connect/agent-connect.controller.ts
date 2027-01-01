import { All, Body, CanActivate, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeController, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthGuard } from '../auth/auth.guard';
import { primaryFrontendUrl } from '../common/frontend-url';
import { AUTH_LIMIT } from '../common/throttling';
import { SECURITY } from '../swagger/swagger.setup';
import { AgentConnectService } from './agent-connect.service';
import { AGENT_CLIENT, AGENT_SCOPE, agentConnectOn, answerTo, challengeHeader, issuer, readAsk, resourceCard, resourceOf, serverCard } from './agent-grants';
import { AgentToolsService } from './agent-tools.service';

/** What a program asks for, in the words of the protocol. `readAsk` decides; this only lets through single words. */
class AskBody {
  @IsOptional() @IsString() @MaxLength(2_000) client_id?: string;
  @IsOptional() @IsString() @MaxLength(2_000) redirect_uri?: string;
  @IsOptional() @IsString() @MaxLength(2_000) response_type?: string;
  @IsOptional() @IsString() @MaxLength(2_000) code_challenge?: string;
  @IsOptional() @IsString() @MaxLength(2_000) code_challenge_method?: string;
  @IsOptional() @IsString() @MaxLength(2_000) resource?: string;
  @IsOptional() @IsString() @MaxLength(2_000) scope?: string;
  @IsOptional() @IsString() @MaxLength(2_000) state?: string;
}
class TokenBody {
  @IsOptional() @IsString() @MaxLength(2_000) grant_type?: string;
  @IsOptional() @IsString() @MaxLength(2_000) client_id?: string;
  @IsOptional() @IsString() @MaxLength(2_000) code?: string;
  @IsOptional() @IsString() @MaxLength(2_000) code_verifier?: string;
  @IsOptional() @IsString() @MaxLength(2_000) redirect_uri?: string;
  @IsOptional() @IsString() @MaxLength(2_000) refresh_token?: string;
  @IsOptional() @IsString() @MaxLength(2_000) resource?: string;
}
class RevokeBody {
  @IsOptional() @IsString() @MaxLength(2_000) token?: string;
}

interface Person { user: { sub: string; sv?: number } }
type Json = { status(code: number): { json(body: unknown): void; end(): void }; setHeader(name: string, value: string): void };

/** Switched off, there is nothing here, for everybody. */
@Injectable()
export class AgentConnectSwitch implements CanActivate {
  canActivate(): boolean {
    if (!agentConnectOn()) throw new NotFoundException();
    return true;
  }
}

/** The cards by which a program finds the sign-in. Public, and the same for everybody. */
@ApiExcludeController()
@UseGuards(AgentConnectSwitch)
@Controller('.well-known')
export class AgentCardsController {
  @Get(['oauth-protected-resource', 'oauth-protected-resource/mcp'])
  resource() {
    return resourceCard(issuer());
  }
  @Get('oauth-authorization-server')
  server() {
    return serverCard(issuer(), `${primaryFrontendUrl()}/connect-agent`);
  }
}

/** The person's side: allow, see what is connected, disconnect. And the program's side: its keys. */
@ApiTags('Own AI')
@UseGuards(AgentConnectSwitch)
@Controller('agents')
export class AgentConnectController {
  constructor(private readonly agents: AgentConnectService) {}

  /** What the page shows before anybody presses Allow. Nothing is made yet. */
  @Get('ask')
  @UseGuards(AuthGuard)
  @ApiBearerAuth(SECURITY.bearer)
  async ask(@Req() req: Person, @Query() query: Record<string, unknown>) {
    const read = readAsk(query, issuer());
    if (!read.ok) return { ok: false, problem: read.problem };
    const account = await this.agents.accountFor(req.user.sub);
    if (!account) return { ok: false, problem: 'Connecting your own AI is not open to this account yet.' };
    return { ok: true, account, name: AGENT_CLIENT.name, goesTo: new URL(read.ask.redirectUri).host, may: AgentToolsService.SAYS, never: AgentToolsService.NEVER, deny: answerTo(read.ask, issuer(), { error: 'access_denied' }) };
  }

  @Post('allow')
  @HttpCode(200)
  @Throttle(AUTH_LIMIT)
  @UseGuards(AuthGuard)
  @ApiBearerAuth(SECURITY.bearer)
  allow(@Req() req: Person, @Body() body: AskBody) {
    return this.agents.allow(req.user, { ...body }, issuer());
  }

  @Get('connections')
  @UseGuards(AuthGuard)
  @ApiBearerAuth(SECURITY.bearer)
  async connections(@Req() req: Person) {
    const allowed = await this.agents.mayConnect(req.user.sub);
    return { allowed, connected: await this.agents.list(req.user.sub), command: allowed ? `claude mcp add --transport http --scope user --client-id ${AGENT_CLIENT.id} startova ${resourceOf(issuer())}` : null };
  }

  @Delete('connections/:id')
  @HttpCode(204)
  @UseGuards(AuthGuard)
  @ApiBearerAuth(SECURITY.bearer)
  disconnect(@Req() req: Person, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.agents.disconnect(req.user.sub, id);
  }

  @Post('token')
  @Throttle({ route: { ttl: 60_000, limit: 30 } })
  async token(@Body() body: TokenBody, @Res() res: Json) {
    const made = await this.agents.token({ ...body }, issuer());
    res.status('error' in made ? 400 : 200).json(made);
  }

  @Post('revoke')
  @HttpCode(200)
  @Throttle({ route: { ttl: 60_000, limit: 30 } })
  async revoke(@Body() body: RevokeBody) {
    await this.agents.revoke(body.token);
    return {};
  }
}

/** Where the program works. Its key is the only way in: a StartOva sign-in does not open this, nor its key anything else. */
@ApiExcludeController()
@UseGuards(AgentConnectSwitch)
@Controller('mcp')
export class AgentMcpController {
  private readonly handle: (req: IncomingMessage, res: ServerResponse, body?: unknown) => Promise<void>;

  constructor(private readonly agents: AgentConnectService, tools: AgentToolsService) {
    this.handle = toNodeHandler(createMcpHandler((ctx) => tools.serverFor(ctx))) as typeof this.handle;
  }

  @All()
  @Throttle({ route: { ttl: 60_000, limit: 240 } })
  async mcp(@Req() req: IncomingMessage & { body?: unknown; auth?: unknown }, @Res() res: ServerResponse & Json) {
    // Programs send no origin. A web page does, and no page has business here.
    if (req.headers.origin) return res.status(403).end();
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).end(); }
    const who = await this.agents.whoIs(req.headers.authorization);
    if (!who) {
      res.setHeader('WWW-Authenticate', challengeHeader(issuer(), req.headers.authorization ? 'invalid_token' : undefined));
      return res.status(401).json({ error: req.headers.authorization ? 'invalid_token' : 'unauthorized' });
    }
    // The key itself goes no further than here.
    req.auth = { token: '', clientId: AGENT_CLIENT.id, scopes: [AGENT_SCOPE], extra: { userId: who.userId } };
    delete req.headers.authorization;
    await this.handle(req, res, req.body);
  }
}
