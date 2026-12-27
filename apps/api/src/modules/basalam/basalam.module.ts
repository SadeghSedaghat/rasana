/**
 * The Basalam adapter (packages/shared/src/basalam/basalam.adapter.ts) is registered with the
 * provider-independent adapter registry inside IntegrationsService. Routes that are Basalam-specific
 * (OAuth start/complete, personal token, callback) live in IntegrationsController under
 * /api/v1/integrations/basalam/*. This module re-exports the integrations module for clarity.
 */
import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module';

@Module({ imports: [IntegrationsModule], exports: [IntegrationsModule] })
export class BasalamModule {}
