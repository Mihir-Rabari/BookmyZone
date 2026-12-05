import { Module } from '@nestjs/common';
import { LoyaltyController } from './loyalty.controller';
import { LoyaltyPoolsService } from './loyalty-pools.service';
import { LoyaltyProgramsService } from './loyalty-programs.service';

@Module({ controllers: [LoyaltyController], providers: [LoyaltyProgramsService, LoyaltyPoolsService], exports: [LoyaltyProgramsService, LoyaltyPoolsService] })
export class LoyaltyModule {}
