import { BadRequestException, Injectable, type PipeTransform } from '@nestjs/common';

/**
 * For a body that another service reads field by field (a strategy, a rule, a telemetry batch): it has no class here,
 * but it is a plain object of a sensible size and nothing else. `null` leaves the size to the server's own limit.
 */
@Injectable()
export class PlainObjectPipe implements PipeTransform<unknown, Record<string, unknown>> {
  constructor(private readonly maxChars: number | null = 64_000) {}

  transform(value: unknown): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('The body must be an object');
    if (this.maxChars !== null && JSON.stringify(value).length > this.maxChars) throw new BadRequestException('The body is too large');
    return value as Record<string, unknown>;
  }
}
