import {
  Body,
  Controller,
  Delete,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAccessGuard } from '../auth/guards/jwt-access.guard';
import { RequirePermissions } from '../authorization/decorators/permissions.decorator';
import { PermissionsGuard } from '../authorization/guards/permissions.guard';
import { PERMISSIONS } from '../authorization/permissions.constants';
import { CreateProductPhotoDto } from './dto/create-product-photo.dto';
import { UpdateProductPhotoDto } from './dto/update-product-photo.dto';
import { ProductPhotosService } from './product-photos.service';

@UseGuards(JwtAccessGuard, PermissionsGuard)
@Controller('product-photos')
export class ProductPhotosController {
  constructor(private readonly productPhotosService: ProductPhotosService) {}

  @RequirePermissions(PERMISSIONS.PRODUCT_PHOTOS.CREATE)
  @Post()
  create(@Body() dto: CreateProductPhotoDto) {
    return this.productPhotosService.create(dto);
  }

  @RequirePermissions(PERMISSIONS.PRODUCT_PHOTOS.UPDATE)
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProductPhotoDto,
  ) {
    return this.productPhotosService.update(id, dto);
  }

  @RequirePermissions(PERMISSIONS.PRODUCT_PHOTOS.DELETE)
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.productPhotosService.remove(id);
  }
}
