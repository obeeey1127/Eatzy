import { Module } from '@nestjs/common';
import { IngredientMergeService } from './ingredient-merge.service';

@Module({
  providers: [IngredientMergeService],
  exports: [IngredientMergeService],
})
export class IngredientsModule {}
