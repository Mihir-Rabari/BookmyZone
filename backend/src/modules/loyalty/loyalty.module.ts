import { Module } from '@nestjs/common';
import { LoyaltyController } from './loyalty.controller';
import { LoyaltyProgramsService } from './loyalty-programs.service';

@Module({ controllers: [LoyaltyController], providers: [LoyaltyProgramsService], exports: [LoyaltyProgramsService] })
export class LoyaltyModule {}
