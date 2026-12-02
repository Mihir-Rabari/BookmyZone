import { Module } from '@nestjs/common';
import { CATALOG_CONTROLLERS } from './catalog.controller';
import { CatalogService } from './catalog.service';

@Module({ controllers: CATALOG_CONTROLLERS, providers: [CatalogService], exports: [CatalogService] })
export class CatalogModule {}
