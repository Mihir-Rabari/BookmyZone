import { Module } from '@nestjs/common';
import { PlannedAdminRoutesController } from './planned.controller';

@Module({ controllers: [PlannedAdminRoutesController] })
export class PlannedRoutesModule {}
