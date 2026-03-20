const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { ForbiddenException } = require('@nestjs/common');
const { JwtService } = require('@nestjs/jwt');
const { AuthService } = require('../dist/auth/auth.service');
const { AuthorizationService } = require('../dist/authorization/authorization.service');
const { PERMISSIONS } = require('../dist/authorization/permissions.constants');
const { CartItemsService } = require('../dist/cart-items/cart-items.service');
const { ProductPhotosService } = require('../dist/product-photos/product-photos.service');
const { ProductsService } = require('../dist/products/products.service');
const { CommentsService } = require('../dist/comments/comments.service');
const { OrdersService } = require('../dist/orders/orders.service');
const { RolesService } = require('../dist/roles/roles.service');
const { UsersService } = require('../dist/users/users.service');

function clone(value) {
  if (value === null || value === undefined) {
    return value;
  }

  if (value instanceof Date) {
    return new Date(value.getTime());
  }

  if (Array.isArray(value)) {
    return value.map((item) => clone(item));
  }

  if (typeof value !== 'object') {
    return value;
  }

  if (Object.getPrototypeOf(value) !== Object.prototype) {
    return value;
  }

  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    result[key] = clone(entry);
  }
  return result;
}

function projectRecord(record, shape, mode = 'select') {
  if (!record || !shape) {
    return record ? clone(record) : record;
  }

  const result = mode === 'include' ? clone(record) : {};

  for (const [key, descriptor] of Object.entries(shape)) {
    if (descriptor === true) {
      result[key] = clone(record[key]);
      continue;
    }

    if (!descriptor || typeof descriptor !== 'object') {
      continue;
    }

    if ('select' in descriptor) {
      result[key] = projectValue(record[key], descriptor.select, 'select');
      continue;
    }

    if ('include' in descriptor) {
      result[key] = projectValue(record[key], descriptor.include, 'include');
      continue;
    }

    if (mode === 'include') {
      result[key] = clone(record[key]);
      continue;
    }

    result[key] = projectValue(record[key], descriptor, 'select');
  }

  return result;
}

function projectValue(value, shape, mode) {
  if (value === null || value === undefined) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => projectRecord(item, shape, mode));
  }

  if (typeof value === 'object') {
    return projectRecord(value, shape, mode);
  }

  return clone(value);
}

function applySelect(record, select) {
  return projectRecord(record, select, 'select');
}

function applyInclude(record, include) {
  return projectRecord(record, include, 'include');
}

function buildUserRecord({
  id,
  firstName,
  lastName,
  username,
  email,
  roleNames,
}) {
  const now = new Date();

  return {
    id,
    firstName,
    lastName,
    fullName: `${firstName} ${lastName}`,
    username,
    email,
    role: roleNames[0] ?? 'USER',
    userRoles: roleNames.map((roleName) => ({
      roleId: `role-${roleName.toLowerCase()}`,
      role: {
        id: `role-${roleName.toLowerCase()}`,
        name: roleName,
      },
    })),
    createdAt: now,
    updatedAt: now,
  };
}

function buildAuthenticatedUser({
  userId,
  email,
  username,
  roleNames,
  permissions,
  sessionId = 'session-1',
}) {
  return {
    userId,
    sessionId,
    email,
    username,
    legacyRole: roleNames[0] ?? 'USER',
    roles: roleNames.map((roleName) => ({
      id: `role-${roleName.toLowerCase()}`,
      name: roleName,
    })),
    permissions: [...permissions],
  };
}

function createPermissionAwareAuthorizationService() {
  return {
    hasPermission(user, permission) {
      return user.permissions.includes(permission);
    },
    assertOwnershipOrPermission(params) {
      if (params.permissions.includes(params.anyPermission)) {
        return;
      }

      if (
        params.ownerId === params.currentUserId &&
        params.permissions.includes(params.ownPermission)
      ) {
        return;
      }

      throw new ForbiddenException('Forbidden');
    },
  };
}

class FakeAuthorizationPrisma {
  constructor() {
    this.users = [];
    this.sessions = [];
    this.roles = [];
    this.rolePermissions = [];
    this.userRoleAssignments = [];

    this.user = {
      create: async ({ data, select }) => {
        const duplicate = this.users.find(
          (user) => user.email === data.email || user.username === data.username,
        );

        if (duplicate) {
          const error = new Error('Unique constraint failed');
          error.code = 'P2002';
          throw error;
        }

        const user = {
          id: randomUUID(),
          createdAt: new Date(),
          updatedAt: new Date(),
          role: 'USER',
          firstName: data.firstName,
          lastName: data.lastName,
          fullName: data.fullName,
          username: data.username,
          email: data.email,
          passwordHash: data.passwordHash,
        };
        this.users.push(user);

        if (data.userRoles?.create?.roleId) {
          this.userRoleAssignments.push({
            userId: user.id,
            roleId: data.userRoles.create.roleId,
          });
        }

        const expandedUser = this.expandUser(user);
        return select ? applySelect(expandedUser, select) : clone(expandedUser);
      },
      findFirst: async ({ where }) => {
        const [emailCheck, usernameCheck] = where.OR;
        const user = this.users.find(
          (item) =>
            item.email === emailCheck.email || item.username === usernameCheck.username,
        );
        return user ? clone(user) : null;
      },
      findUnique: async ({ where, select }) => {
        const user = this.users.find((item) => item.id === where.id);
        if (!user) {
          return null;
        }

        const expandedUser = this.expandUser(user);
        return select ? applySelect(expandedUser, select) : clone(expandedUser);
      },
      findMany: async ({ where, select, orderBy } = {}) => {
        let users = this.users.slice();

        if (where?.id) {
          users = users.filter((item) => item.id === where.id);
        }

        if (orderBy?.createdAt === 'desc') {
          users.sort((left, right) => right.createdAt - left.createdAt);
        }

        return users.map((user) => {
          const expandedUser = this.expandUser(user);
          return select ? applySelect(expandedUser, select) : clone(expandedUser);
        });
      },
      update: async ({ where, data, select }) => {
        const user = this.users.find((item) => item.id === where.id);
        Object.assign(user, data, { updatedAt: new Date() });
        const expandedUser = this.expandUser(user);
        return select ? applySelect(expandedUser, select) : clone(expandedUser);
      },
    };

    this.authSession = {
      create: async ({ data }) => {
        const session = {
          id: randomUUID(),
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        this.sessions.push(session);
        return clone(session);
      },
      update: async ({ where, data }) => {
        const session = this.sessions.find((item) => item.id === where.id);
        Object.assign(session, data, { updatedAt: new Date() });
        return clone(session);
      },
      findUnique: async ({ where, include, select }) => {
        const session = this.sessions.find((item) => item.id === where.id);
        if (!session) {
          return null;
        }

        if (select) {
          return applySelect(session, select);
        }

        const user = this.users.find((item) => item.id === session.userId);
        const expandedUser = user ? this.expandUser(user) : null;

        return {
          ...clone(session),
          user: include?.user?.select
            ? applySelect(expandedUser, include.user.select)
            : clone(expandedUser),
        };
      },
      deleteMany: async ({ where }) => {
        const before = this.sessions.length;
        this.sessions = this.sessions.filter((session) => {
          if (where.id && session.id !== where.id) {
            return true;
          }

          if (where.userId && session.userId !== where.userId) {
            return true;
          }

          return false;
        });
        return { count: before - this.sessions.length };
      },
    };

    this.role = {
      upsert: async ({ where, create }) => {
        const existingRole = this.roles.find((role) => role.name === where.name);
        if (existingRole) {
          return clone(existingRole);
        }

        const role = {
          id: randomUUID(),
          name: create.name,
        };
        this.roles.push(role);
        return clone(role);
      },
      findMany: async ({ where, select, include, orderBy } = {}) => {
        let roles = this.roles.slice();

        if (where?.id?.in) {
          roles = roles.filter((role) => where.id.in.includes(role.id));
        }

        if (orderBy?.name === 'asc') {
          roles.sort((left, right) => left.name.localeCompare(right.name));
        }

        return roles.map((role) => {
          const expandedRole = this.expandRole(role);
          if (select) {
            return applySelect(expandedRole, select);
          }

          if (include) {
            return applyInclude(expandedRole, include);
          }

          return clone(expandedRole);
        });
      },
      findUnique: async ({ where, select, include }) => {
        const role = this.roles.find((item) => {
          if (where.id) {
            return item.id === where.id;
          }

          if (where.name) {
            return item.name === where.name;
          }

          return false;
        });

        if (!role) {
          return null;
        }

        const expandedRole = this.expandRole(role);
        if (select) {
          return applySelect(expandedRole, select);
        }

        if (include) {
          return applyInclude(expandedRole, include);
        }

        return clone(expandedRole);
      },
      findUniqueOrThrow: async ({ where, include }) => {
        const role = await this.role.findUnique({ where, include });
        if (!role) {
          throw new Error('Role not found');
        }
        return role;
      },
      create: async ({ data, include }) => {
        if (this.roles.some((role) => role.name === data.name)) {
          const error = new Error('Unique constraint failed');
          error.code = 'P2002';
          throw error;
        }

        const role = {
          id: randomUUID(),
          name: data.name,
        };
        this.roles.push(role);

        if (data.rolePermissions?.createMany?.data) {
          for (const entry of data.rolePermissions.createMany.data) {
            this.rolePermissions.push({
              roleId: role.id,
              permissionKey: entry.permissionKey,
            });
          }
        }

        const expandedRole = this.expandRole(role);
        return include ? applyInclude(expandedRole, include) : clone(expandedRole);
      },
    };

    this.rolePermission = {
      createMany: async ({ data }) => {
        for (const entry of data) {
          if (
            !this.rolePermissions.some(
              (item) =>
                item.roleId === entry.roleId &&
                item.permissionKey === entry.permissionKey,
            )
          ) {
            this.rolePermissions.push(clone(entry));
          }
        }
        return { count: data.length };
      },
      deleteMany: async ({ where }) => {
        const before = this.rolePermissions.length;
        this.rolePermissions = this.rolePermissions.filter(
          (item) => item.roleId !== where.roleId,
        );
        return { count: before - this.rolePermissions.length };
      },
    };

    this.userRoleAssignment = {
      create: async ({ data }) => {
        this.userRoleAssignments.push(clone(data));
        return clone(data);
      },
      createMany: async ({ data }) => {
        for (const entry of data) {
          if (
            !this.userRoleAssignments.some(
              (item) =>
                item.userId === entry.userId && item.roleId === entry.roleId,
            )
          ) {
            this.userRoleAssignments.push(clone(entry));
          }
        }
        return { count: data.length };
      },
      deleteMany: async ({ where }) => {
        const before = this.userRoleAssignments.length;
        this.userRoleAssignments = this.userRoleAssignments.filter(
          (item) => item.userId !== where.userId,
        );
        return { count: before - this.userRoleAssignments.length };
      },
    };
  }

  expandRole(role) {
    return {
      ...clone(role),
      rolePermissions: this.rolePermissions
        .filter((item) => item.roleId === role.id)
        .sort((left, right) => left.permissionKey.localeCompare(right.permissionKey))
        .map((item) => clone(item)),
    };
  }

  expandUser(user) {
    return {
      ...clone(user),
      userRoles: this.userRoleAssignments
        .filter((item) => item.userId === user.id)
        .map((item) => ({
          userId: item.userId,
          roleId: item.roleId,
          role: clone(this.expandRole(this.roles.find((role) => role.id === item.roleId))),
        })),
    };
  }

  async $transaction(callback) {
    return callback(this);
  }
}

class FakeProductPhotosPrisma {
  constructor() {
    this.products = [
      {
        id: 'product-1',
        primaryPhotoUrl: null,
      },
    ];
    this.photos = [];

    this.product = {
      findUnique: async ({ where, select }) => {
        const product = this.products.find((item) => item.id === where.id);
        return product ? applySelect(product, select) : null;
      },
      update: async ({ where, data }) => {
        const product = this.products.find((item) => item.id === where.id);
        Object.assign(product, data);
        return clone(product);
      },
    };

    this.productPhoto = {
      count: async ({ where }) =>
        this.photos.filter((item) => item.productId === where.productId).length,
      create: async ({ data }) => {
        const photo = {
          id: randomUUID(),
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        this.photos.push(photo);
        return clone(photo);
      },
      findUnique: async ({ where }) => {
        const photo = this.photos.find((item) => item.id === where.id);
        return photo ? clone(photo) : null;
      },
      findUniqueOrThrow: async ({ where }) => {
        const photo = this.photos.find((item) => item.id === where.id);
        if (!photo) {
          throw new Error('Photo not found');
        }
        return clone(photo);
      },
      update: async ({ where, data }) => {
        const photo = this.photos.find((item) => item.id === where.id);
        Object.assign(photo, data, { updatedAt: new Date() });
        return clone(photo);
      },
      findMany: async ({ where, select }) => {
        const items = this.photos
          .filter((item) => item.productId === where.productId)
          .sort((left, right) => {
            if (left.order !== right.order) {
              return left.order - right.order;
            }

            return left.createdAt - right.createdAt;
          });

        return select
          ? items.map((item) => applySelect(item, select))
          : items.map((item) => clone(item));
      },
      delete: async ({ where }) => {
        const index = this.photos.findIndex((item) => item.id === where.id);
        const [removed] = this.photos.splice(index, 1);
        return clone(removed);
      },
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const photo of this.photos) {
          if (photo.productId === where.productId) {
            Object.assign(photo, data, { updatedAt: new Date() });
            count += 1;
          }
        }
        return { count };
      },
    };
  }

  async $transaction(callback) {
    return callback(this);
  }
}

class FakeCommentsPrisma {
  constructor() {
    this.products = [
      {
        id: 'product-1',
        commentCount: 0,
        averageRating: 0,
      },
    ];
    this.users = [
      buildUserRecord({
        id: 'user-1',
        firstName: 'Test',
        lastName: 'Owner',
        username: 'owner',
        email: 'owner@example.com',
        roleNames: ['USER'],
      }),
      buildUserRecord({
        id: 'user-2',
        firstName: 'Test',
        lastName: 'Moderator',
        username: 'moderator',
        email: 'moderator@example.com',
        roleNames: ['MODERATOR'],
      }),
    ];
    this.comments = [];

    this.product = {
      findUnique: async ({ where, select }) => {
        const product = this.products.find((item) => item.id === where.id);
        return product ? applySelect(product, select) : null;
      },
      update: async ({ where, data }) => {
        const product = this.products.find((item) => item.id === where.id);
        Object.assign(product, data);
        return clone(product);
      },
    };

    this.productComment = {
      create: async ({ data }) => {
        const comment = {
          id: randomUUID(),
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        this.comments.push(comment);
        return this.attachComment(comment);
      },
      aggregate: async ({ where }) => {
        const items = this.comments.filter((item) => item.productId === where.productId);
        const count = items.length;
        const average =
          count === 0
            ? null
            : items.reduce((sum, item) => sum + item.rating, 0) / count;

        return {
          _avg: { rating: average },
          _count: { _all: count },
        };
      },
      findMany: async ({ where }) =>
        this.comments
          .filter((item) => {
            if (where.productId && item.productId !== where.productId) {
              return false;
            }

            if (where.rating && item.rating !== where.rating) {
              return false;
            }

            return true;
          })
          .sort((left, right) => right.createdAt - left.createdAt)
          .map((item) => this.attachComment(item)),
      findUnique: async ({ where }) => {
        const comment = this.comments.find((item) => item.id === where.id);
        return comment ? this.attachComment(comment) : null;
      },
      update: async ({ where, data }) => {
        const comment = this.comments.find((item) => item.id === where.id);
        Object.assign(comment, data, { updatedAt: new Date() });
        return this.attachComment(comment);
      },
      delete: async ({ where }) => {
        const index = this.comments.findIndex((item) => item.id === where.id);
        const [removed] = this.comments.splice(index, 1);
        return clone(removed);
      },
    };
  }

  attachComment(comment) {
    const user = this.users.find((item) => item.id === comment.userId);
    return {
      ...clone(comment),
      user: clone(user),
    };
  }

  async $transaction(callback) {
    return callback(this);
  }
}

class FakeProductsPrisma {
  constructor() {
    const now = new Date();
    this.products = [
      {
        id: 'product-1',
        categoryId: 'category-a',
        name: 'Alpha',
        slug: 'alpha',
        shortDescription: 'alpha short',
        longDescription: 'alpha long',
        price: 250,
        stockQuantity: 10,
        primaryPhotoUrl: null,
        commentCount: 5,
        averageRating: 4.5,
        createdAt: new Date(now.getTime() - 1000),
        updatedAt: now,
        category: {
          id: 'category-a',
          name: 'A',
          slug: 'a',
          order: 1,
          createdAt: now,
          updatedAt: now,
        },
        photos: [],
      },
      {
        id: 'product-2',
        categoryId: 'category-a',
        name: 'Beta',
        slug: 'beta',
        shortDescription: 'beta short',
        longDescription: 'beta long',
        price: 150,
        stockQuantity: 7,
        primaryPhotoUrl: null,
        commentCount: 3,
        averageRating: 3.5,
        createdAt: now,
        updatedAt: now,
        category: {
          id: 'category-a',
          name: 'A',
          slug: 'a',
          order: 1,
          createdAt: now,
          updatedAt: now,
        },
        photos: [],
      },
      {
        id: 'product-3',
        categoryId: 'category-b',
        name: 'Gamma',
        slug: 'gamma',
        shortDescription: 'gamma short',
        longDescription: 'gamma long',
        price: 600,
        stockQuantity: 2,
        primaryPhotoUrl: null,
        commentCount: 10,
        averageRating: 4.9,
        createdAt: new Date(now.getTime() - 2000),
        updatedAt: now,
        category: {
          id: 'category-b',
          name: 'B',
          slug: 'b',
          order: 2,
          createdAt: now,
          updatedAt: now,
        },
        photos: [],
      },
    ];

    this.product = {
      findMany: async ({ where, orderBy }) => {
        let items = this.products.slice();

        if (where.categoryId) {
          items = items.filter((item) => item.categoryId === where.categoryId);
        }

        if (where.price?.gte !== undefined) {
          items = items.filter((item) => item.price >= Number(where.price.gte));
        }

        if (where.price?.lte !== undefined) {
          items = items.filter((item) => item.price <= Number(where.price.lte));
        }

        if (where.averageRating?.gte !== undefined) {
          items = items.filter(
            (item) => item.averageRating >= Number(where.averageRating.gte),
          );
        }

        const [sortRule] = orderBy;
        const [field, direction] = Object.entries(sortRule)[0];
        items.sort((left, right) => {
          const leftValue = left[field];
          const rightValue = right[field];

          if (leftValue < rightValue) {
            return direction === 'asc' ? -1 : 1;
          }

          if (leftValue > rightValue) {
            return direction === 'asc' ? 1 : -1;
          }

          return 0;
        });

        return items.map((item) => clone(item));
      },
    };
  }
}

class FakeCartOrderPrisma {
  constructor() {
    const now = new Date();
    this.users = [
      buildUserRecord({
        id: 'user-1',
        firstName: 'Cart',
        lastName: 'User',
        username: 'cart-user',
        email: 'cart@example.com',
        roleNames: ['USER'],
      }),
      buildUserRecord({
        id: 'user-2',
        firstName: 'Admin',
        lastName: 'User',
        username: 'admin-user',
        email: 'admin@example.com',
        roleNames: ['ADMIN'],
      }),
    ];
    this.products = [
      {
        id: 'product-1',
        categoryId: 'category-a',
        name: 'Phone',
        slug: 'phone',
        shortDescription: 'phone short',
        longDescription: 'phone long',
        price: 50,
        stockQuantity: 5,
        primaryPhotoUrl: null,
        commentCount: 0,
        averageRating: 0,
        createdAt: now,
        updatedAt: now,
        category: {
          id: 'category-a',
          name: 'Electronics',
          slug: 'electronics',
          order: 1,
          createdAt: now,
          updatedAt: now,
        },
        photos: [],
      },
      {
        id: 'product-2',
        categoryId: 'category-a',
        name: 'Cable',
        slug: 'cable',
        shortDescription: 'cable short',
        longDescription: 'cable long',
        price: 20,
        stockQuantity: 0,
        primaryPhotoUrl: null,
        commentCount: 0,
        averageRating: 0,
        createdAt: now,
        updatedAt: now,
        category: {
          id: 'category-a',
          name: 'Electronics',
          slug: 'electronics',
          order: 1,
          createdAt: now,
          updatedAt: now,
        },
        photos: [],
      },
    ];
    this.cartItems = [];
    this.orders = [];
    this.orderItems = [];

    this.product = {
      findUnique: async ({ where, select }) => {
        const product = this.products.find((item) => item.id === where.id);
        return product ? applySelect(product, select) : null;
      },
      updateMany: async ({ where, data }) => {
        const product = this.products.find((item) => item.id === where.id);
        if (!product) {
          return { count: 0 };
        }

        if (
          where.stockQuantity?.gte !== undefined &&
          product.stockQuantity < where.stockQuantity.gte
        ) {
          return { count: 0 };
        }

        if (data.stockQuantity?.decrement !== undefined) {
          product.stockQuantity -= data.stockQuantity.decrement;
        }

        product.updatedAt = new Date();
        return { count: 1 };
      },
    };

    this.cartItem = {
      findUnique: async ({ where, include }) => {
        let cartItem;
        if (where.id) {
          cartItem = this.cartItems.find((item) => item.id === where.id);
        } else if (where.userId_productId) {
          cartItem = this.cartItems.find(
            (item) =>
              item.userId === where.userId_productId.userId &&
              item.productId === where.userId_productId.productId,
          );
        }

        return cartItem ? this.attachCartItem(cartItem, include) : null;
      },
      create: async ({ data, include }) => {
        const cartItem = {
          id: randomUUID(),
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        this.cartItems.push(cartItem);
        return this.attachCartItem(cartItem, include);
      },
      update: async ({ where, data, include }) => {
        const cartItem = this.cartItems.find((item) => item.id === where.id);
        Object.assign(cartItem, data, { updatedAt: new Date() });
        return this.attachCartItem(cartItem, include);
      },
      findMany: async ({ where, include }) => {
        return this.cartItems
          .filter((item) => item.userId === where.userId)
          .sort((left, right) => right.createdAt - left.createdAt)
          .map((item) => this.attachCartItem(item, include));
      },
      deleteMany: async ({ where }) => {
        const before = this.cartItems.length;
        this.cartItems = this.cartItems.filter((item) => {
          if (where.userId && item.userId !== where.userId) {
            return true;
          }

          if (where.id && item.id !== where.id) {
            return true;
          }

          return false;
        });

        return { count: before - this.cartItems.length };
      },
    };

    this.order = {
      create: async ({ data, include }) => {
        const order = {
          id: randomUUID(),
          userId: data.userId,
          totalPrice: Number(data.totalPrice),
          status: data.status,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        this.orders.push(order);

        for (const item of data.items.create) {
          this.orderItems.push({
            id: randomUUID(),
            orderId: order.id,
            productId: item.productId,
            quantity: item.quantity,
            unitPrice: Number(item.unitPrice),
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }

        return this.attachOrder(order, include);
      },
      findMany: async ({ where, include }) =>
        this.orders
          .filter((order) => (where?.userId ? order.userId === where.userId : true))
          .slice()
          .sort((left, right) => right.createdAt - left.createdAt)
          .map((order) => this.attachOrder(order, include)),
      findUnique: async ({ where, include, select }) => {
        const order = this.orders.find((item) => item.id === where.id);
        if (!order) {
          return null;
        }

        if (select) {
          return applySelect(order, select);
        }

        return this.attachOrder(order, include);
      },
      update: async ({ where, data, include }) => {
        const order = this.orders.find((item) => item.id === where.id);
        Object.assign(order, data, { updatedAt: new Date() });
        return this.attachOrder(order, include);
      },
    };
  }

  attachCartItem(cartItem, include) {
    if (!include?.product) {
      return clone(cartItem);
    }

    const product = this.products.find((item) => item.id === cartItem.productId);
    return {
      ...clone(cartItem),
      product: clone(product),
    };
  }

  attachOrder(order, include) {
    const user = this.users.find((item) => item.id === order.userId);
    const items = this.orderItems
      .filter((item) => item.orderId === order.id)
      .map((item) => ({
        ...clone(item),
        product: clone(this.products.find((product) => product.id === item.productId)),
      }));

    if (!include) {
      return clone(order);
    }

    return {
      ...clone(order),
      user: include.user?.select ? applySelect(user, include.user.select) : clone(user),
      items,
    };
  }

  async $transaction(callback) {
    return callback(this);
  }
}

async function run(name, callback) {
  try {
    await callback();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

async function testAuthAndRoleBootstrap() {
  process.env.JWT_ACCESS_SECRET = 'test-access-secret';
  process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
  process.env.JWT_ACCESS_TTL = '15m';
  process.env.JWT_REFRESH_TTL = '30d';
  process.env.BCRYPT_SALT_ROUNDS = '4';

  const prisma = new FakeAuthorizationPrisma();
  const jwtService = new JwtService();
  const authorizationService = new AuthorizationService(prisma);
  const rolesService = new RolesService(prisma, authorizationService);
  await rolesService.bootstrapRoles();
  const authService = new AuthService(prisma, jwtService, rolesService);

  const registered = await authService.register({
    firstName: 'Ada',
    lastName: 'Lovelace',
    username: 'ada',
    email: 'ada@example.com',
    password: 'password123',
  });

  assert.equal(registered.user.fullName, 'Ada Lovelace');
  assert.equal(registered.user.role, 'USER');
  assert.deepEqual(
    registered.user.roles.map((role) => role.name),
    ['USER'],
  );
  assert.ok(registered.accessToken);
  assert.ok(registered.refreshToken);
  assert.equal(prisma.sessions.length, 1);

  const login = await authService.login({
    emailOrUsername: 'ada',
    password: 'password123',
  });

  const authContext = await authorizationService.getAuthorizationContextForUser(
    login.user.id,
  );
  assert.ok(authContext.permissions.includes(PERMISSIONS.PRODUCTS.READ));
  assert.ok(authContext.permissions.includes(PERMISSIONS.ORDERS.CREATE_OWN));

  const rotated = await authService.refresh({ refreshToken: login.refreshToken });
  assert.ok(rotated.accessToken);
  assert.notEqual(rotated.refreshToken, login.refreshToken);

  await assert.rejects(
    authService.refresh({ refreshToken: login.refreshToken }),
    (error) => error.status === 401,
  );

  const latestSession = prisma.sessions.find((session) => session.userId === login.user.id);
  const currentUser = buildAuthenticatedUser({
    userId: login.user.id,
    email: login.user.email,
    username: login.user.username,
    roleNames: authContext.roles.map((role) => role.name),
    permissions: authContext.permissions,
    sessionId: latestSession.id,
  });

  const me = await authService.me(currentUser);
  assert.equal(me.username, 'ada');
  assert.deepEqual(
    me.roles.map((role) => role.name),
    ['USER'],
  );

  await authService.logoutAll(currentUser);
  assert.equal(prisma.sessions.length, 0);
}

async function testRoleAndUserManagement() {
  const prisma = new FakeAuthorizationPrisma();
  const authorizationService = new AuthorizationService(prisma);
  const rolesService = new RolesService(prisma, authorizationService);
  await rolesService.bootstrapRoles();
  const usersService = new UsersService(prisma, authorizationService);

  const userRoleId = await rolesService.getDefaultUserRoleId();
  const firstUser = await prisma.user.create({
    data: {
      firstName: 'First',
      lastName: 'User',
      fullName: 'First User',
      username: 'first-user',
      email: 'first@example.com',
      passwordHash: 'hash',
      userRoles: {
        create: {
          roleId: userRoleId,
        },
      },
    },
    select: {
      id: true,
      email: true,
    },
  });
  const secondUser = await prisma.user.create({
    data: {
      firstName: 'Second',
      lastName: 'User',
      fullName: 'Second User',
      username: 'second-user',
      email: 'second@example.com',
      passwordHash: 'hash',
      userRoles: {
        create: {
          roleId: userRoleId,
        },
      },
    },
    select: {
      id: true,
      email: true,
    },
  });

  const supportRole = await rolesService.create({
    name: 'SUPPORT',
    permissionKeys: [PERMISSIONS.COMMENTS.DELETE_ANY],
  });
  assert.deepEqual(supportRole.permissionKeys, [PERMISSIONS.COMMENTS.DELETE_ANY]);

  const updatedRole = await rolesService.updatePermissions(supportRole.id, {
    permissionKeys: [
      PERMISSIONS.COMMENTS.DELETE_ANY,
      PERMISSIONS.ORDERS.READ_ANY,
    ],
  });
  assert.deepEqual(updatedRole.permissionKeys, [
    PERMISSIONS.COMMENTS.DELETE_ANY,
    PERMISSIONS.ORDERS.READ_ANY,
  ]);

  const updatedUser = await usersService.updateRoles(firstUser.id, {
    roleIds: [supportRole.id],
  });
  assert.deepEqual(
    updatedUser.roles.map((role) => role.name),
    ['SUPPORT'],
  );

  const supportContext = await authorizationService.getAuthorizationContextForUser(
    firstUser.id,
  );
  assert.ok(supportContext.permissions.includes(PERMISSIONS.ORDERS.READ_ANY));
  assert.ok(supportContext.permissions.includes(PERMISSIONS.COMMENTS.DELETE_ANY));

  const regularUser = buildAuthenticatedUser({
    userId: secondUser.id,
    email: secondUser.email,
    username: 'second-user',
    roleNames: ['USER'],
    permissions: [PERMISSIONS.USERS.READ_OWN, PERMISSIONS.USERS.UPDATE_OWN],
  });
  const visibleUsers = await usersService.findAll(regularUser);
  assert.equal(visibleUsers.length, 1);
  assert.equal(visibleUsers[0].id, secondUser.id);

  await assert.rejects(
    usersService.findOne(firstUser.id, regularUser),
    (error) => error.status === 403,
  );

  const adminUser = buildAuthenticatedUser({
    userId: 'admin-user',
    email: 'admin@example.com',
    username: 'admin',
    roleNames: ['ADMIN'],
    permissions: [PERMISSIONS.USERS.READ_ANY, PERMISSIONS.USERS.UPDATE_ANY],
  });
  const allUsers = await usersService.findAll(adminUser);
  assert.equal(allUsers.length, 2);
}

async function testProductPhotoService() {
  const prisma = new FakeProductPhotosPrisma();
  const service = new ProductPhotosService(prisma);

  const first = await service.create({
    productId: 'product-1',
    url: 'https://cdn.test/1.jpg',
    size: 100,
  });
  const second = await service.create({
    productId: 'product-1',
    url: 'https://cdn.test/2.jpg',
    size: 200,
  });
  const third = await service.create({
    productId: 'product-1',
    url: 'https://cdn.test/3.jpg',
    size: 300,
  });

  assert.equal(first.order, 1);
  assert.equal(second.order, 2);
  assert.equal(third.order, 3);
  assert.equal(prisma.products[0].primaryPhotoUrl, 'https://cdn.test/1.jpg');

  await service.update(third.id, { order: 1 });
  let orderedPhotos = prisma.photos.slice().sort((a, b) => a.order - b.order);
  assert.deepEqual(
    orderedPhotos.map((photo) => photo.id),
    [third.id, first.id, second.id],
  );

  await service.update(second.id, { isPrimary: true });
  orderedPhotos = prisma.photos.slice().sort((a, b) => a.order - b.order);
  assert.equal(orderedPhotos.filter((photo) => photo.isPrimary).length, 1);
  assert.equal(orderedPhotos.find((photo) => photo.isPrimary).id, second.id);
  assert.equal(prisma.products[0].primaryPhotoUrl, 'https://cdn.test/2.jpg');

  await service.remove(second.id);
  orderedPhotos = prisma.photos.slice().sort((a, b) => a.order - b.order);
  assert.deepEqual(
    orderedPhotos.map((photo) => photo.order),
    [1, 2],
  );
  assert.equal(orderedPhotos.filter((photo) => photo.isPrimary).length, 1);
  assert.equal(orderedPhotos.find((photo) => photo.isPrimary).id, third.id);
  assert.equal(prisma.products[0].primaryPhotoUrl, 'https://cdn.test/3.jpg');
}

async function testCommentsAuthorization() {
  const prisma = new FakeCommentsPrisma();
  const service = new CommentsService(
    prisma,
    createPermissionAwareAuthorizationService(),
  );

  const ownerUser = buildAuthenticatedUser({
    userId: 'user-1',
    email: 'owner@example.com',
    username: 'owner',
    roleNames: ['USER'],
    permissions: [
      PERMISSIONS.COMMENTS.READ,
      PERMISSIONS.COMMENTS.CREATE,
      PERMISSIONS.COMMENTS.UPDATE_OWN,
      PERMISSIONS.COMMENTS.DELETE_OWN,
    ],
  });
  const moderatorUser = buildAuthenticatedUser({
    userId: 'user-2',
    email: 'moderator@example.com',
    username: 'moderator',
    roleNames: ['MODERATOR'],
    permissions: [
      PERMISSIONS.COMMENTS.READ,
      PERMISSIONS.COMMENTS.UPDATE_ANY,
      PERMISSIONS.COMMENTS.DELETE_ANY,
    ],
  });
  const outsiderUser = buildAuthenticatedUser({
    userId: 'user-3',
    email: 'outsider@example.com',
    username: 'outsider',
    roleNames: ['USER'],
    permissions: [PERMISSIONS.COMMENTS.DELETE_OWN],
  });

  await assert.rejects(
    service.create(
      {
        productId: 'product-1',
        title: null,
        content: 'icerik var ama baslik yok',
        rating: 5,
      },
      ownerUser,
    ),
    (error) => error.status === 400,
  );

  const first = await service.create(
    {
      productId: 'product-1',
      title: 'Harika',
      content: null,
      rating: 5,
    },
    ownerUser,
  );
  const second = await service.create(
    {
      productId: 'product-1',
      title: 'Idare eder',
      content: 'ortalama bir urun',
      rating: 3,
    },
    ownerUser,
  );

  assert.equal(prisma.products[0].commentCount, 2);
  assert.equal(Number(prisma.products[0].averageRating), 4);

  const updatedByModerator = await service.update(
    second.id,
    { rating: 1 },
    moderatorUser,
  );
  assert.equal(updatedByModerator.rating, 1);
  assert.equal(Number(prisma.products[0].averageRating), 3);

  await assert.rejects(
    service.remove(first.id, outsiderUser),
    (error) => error.status === 403,
  );

  await service.remove(first.id, moderatorUser);
  assert.equal(prisma.products[0].commentCount, 1);
  assert.equal(Number(prisma.products[0].averageRating), 1);
}

async function testProductFiltering() {
  const prisma = new FakeProductsPrisma();
  const service = new ProductsService(prisma);

  const filtered = await service.findAll({
    categoryId: 'category-a',
    minPrice: 100,
    maxPrice: 300,
    sort: 'price:asc',
  });

  assert.deepEqual(
    filtered.map((product) => product.id),
    ['product-2', 'product-1'],
  );

  const topRated = await service.findAll({
    minRating: 4,
    sort: 'rating:desc',
  });

  assert.deepEqual(
    topRated.map((product) => product.id),
    ['product-3', 'product-1'],
  );

  await assert.rejects(
    service.findAll({
      minPrice: 500,
      maxPrice: 100,
    }),
    (error) => error.status === 400,
  );
}

async function testCartAndOrderAuthorization() {
  const prisma = new FakeCartOrderPrisma();
  const cartItemsService = new CartItemsService(prisma);
  const ordersService = new OrdersService(
    prisma,
    createPermissionAwareAuthorizationService(),
  );

  const regularUser = buildAuthenticatedUser({
    userId: 'user-1',
    email: 'cart@example.com',
    username: 'cart-user',
    roleNames: ['USER'],
    permissions: [
      PERMISSIONS.CARTS.READ_OWN,
      PERMISSIONS.CARTS.UPDATE_OWN,
      PERMISSIONS.ORDERS.CREATE_OWN,
      PERMISSIONS.ORDERS.READ_OWN,
      PERMISSIONS.ORDERS.UPDATE_OWN,
    ],
  });
  const adminUser = buildAuthenticatedUser({
    userId: 'user-2',
    email: 'admin@example.com',
    username: 'admin-user',
    roleNames: ['ADMIN'],
    permissions: [
      PERMISSIONS.CARTS.READ_OWN,
      PERMISSIONS.CARTS.UPDATE_OWN,
      PERMISSIONS.ORDERS.CREATE_OWN,
      PERMISSIONS.ORDERS.READ_OWN,
      PERMISSIONS.ORDERS.READ_ANY,
      PERMISSIONS.ORDERS.UPDATE_OWN,
      PERMISSIONS.ORDERS.UPDATE_ANY,
    ],
  });

  const firstAdd = await cartItemsService.create(
    {
      productId: 'product-1',
      quantity: 2,
    },
    regularUser,
  );
  assert.equal(firstAdd.quantity, 2);
  assert.equal(firstAdd.lineTotal, 100);

  const listedCart = await cartItemsService.findAll(regularUser);
  assert.equal(listedCart.length, 1);

  const secondAdd = await cartItemsService.create(
    {
      productId: 'product-1',
      quantity: 2,
    },
    regularUser,
  );
  assert.equal(secondAdd.quantity, 4);

  await assert.rejects(
    cartItemsService.create(
      {
        productId: 'product-2',
        quantity: 1,
      },
      regularUser,
    ),
    (error) => error.status === 400,
  );

  const updated = await cartItemsService.update(
    secondAdd.id,
    { quantity: 3 },
    regularUser,
  );
  assert.equal(updated.quantity, 3);

  const firstOrder = await ordersService.create(regularUser);
  assert.equal(firstOrder.status, 'PENDING');
  assert.equal(firstOrder.totalPrice, 150);
  assert.equal(firstOrder.items.length, 1);
  assert.equal(
    prisma.products.find((product) => product.id === 'product-1').stockQuantity,
    2,
  );
  assert.equal(prisma.cartItems.length, 0);

  await cartItemsService.create(
    {
      productId: 'product-1',
      quantity: 1,
    },
    adminUser,
  );
  const adminOrder = await ordersService.create(adminUser);
  assert.equal(adminOrder.totalPrice, 50);

  const regularOrders = await ordersService.findAll(regularUser);
  assert.equal(regularOrders.length, 1);
  assert.equal(regularOrders[0].id, firstOrder.id);

  const allOrders = await ordersService.findAll(adminUser);
  assert.equal(allOrders.length, 2);

  await assert.rejects(
    ordersService.findOne(adminOrder.id, regularUser),
    (error) => error.status === 403,
  );

  const ownOrder = await ordersService.findOne(firstOrder.id, regularUser);
  assert.equal(ownOrder.id, firstOrder.id);

  await assert.rejects(
    ordersService.update(firstOrder.id, { status: 'PAID' }, regularUser),
    (error) => error.status === 400,
  );

  const cancelledOrder = await ordersService.update(
    firstOrder.id,
    { status: 'CANCELLED' },
    regularUser,
  );
  assert.equal(cancelledOrder.status, 'CANCELLED');

  const shippedOrder = await ordersService.update(
    firstOrder.id,
    { status: 'SHIPPED' },
    adminUser,
  );
  assert.equal(shippedOrder.status, 'SHIPPED');

  await cartItemsService.create(
    {
      productId: 'product-1',
      quantity: 1,
    },
    regularUser,
  );
  await cartItemsService.clear(regularUser);
  assert.equal(prisma.cartItems.length, 0);
}

async function main() {
  await run(
    'auth service bootstraps default roles and supports register/login/refresh',
    testAuthAndRoleBootstrap,
  );
  await run(
    'roles and users services manage permissions and user role assignments',
    testRoleAndUserManagement,
  );
  await run(
    'product photo service keeps order compact and primary photo in sync',
    testProductPhotoService,
  );
  await run(
    'comments service enforces own/any authorization and updates stats',
    testCommentsAuthorization,
  );
  await run(
    'products service filters and sorts products for stage 2 queries',
    testProductFiltering,
  );
  await run(
    'cart and order services enforce own/any authorization and stock rules',
    testCartAndOrderAuthorization,
  );
  console.log('Smoke tests passed.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
