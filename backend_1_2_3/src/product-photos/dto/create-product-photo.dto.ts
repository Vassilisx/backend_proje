import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Min } from 'class-validator';

export class CreateProductPhotoDto {
  @IsUUID()
  productId!: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  url?: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  data?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  size!: number;
}
