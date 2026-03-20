import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { AuthorizationModule } from './authorization/authorization.module';
import { CartItemsModule } from './cart-items/cart-items.module';
import { CategoriesModule } from './categories/categories.module';
import { CommentsModule } from './comments/comments.module';
import { PrismaModule } from './common/prisma/prisma.module';
import { OrdersModule } from './orders/orders.module';
import { ProductPhotosModule } from './product-photos/product-photos.module';
import { ProductsModule } from './products/products.module';
import { RolesModule } from './roles/roles.module';
import { UsersModule } from './users/users.module';

const isProduction = process.env.NODE_ENV === 'production';
const envFilePath = (isProduction
  ? [process.env.ENV_FILE_PATH, '.env.production']
  : [process.env.ENV_FILE_PATH, '.env', '.env.production']
).filter((value): value is string => Boolean(value));

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath,
    }),
    PrismaModule,
    AuthorizationModule,
    AuthModule,
    UsersModule,
    RolesModule,
    CartItemsModule,
    OrdersModule,
    CategoriesModule,
    ProductsModule,
    ProductPhotosModule,
    CommentsModule,
  ],
})
export class AppModule {}
