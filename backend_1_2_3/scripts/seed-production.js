const fs = require('fs');
const path = require('path');

function loadEnvFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return false;
  }

  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const separatorIndex = line.indexOf('=');
    if (separatorIndex === -1) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim();

    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }

  return true;
}

const candidateEnvFiles = [
  process.env.ENV_FILE_PATH,
  '.env.production',
  '.env',
]
  .filter(Boolean)
  .map((filePath) => path.resolve(process.cwd(), filePath));

for (const envFilePath of candidateEnvFiles) {
  if (loadEnvFile(envFilePath)) {
    break;
  }
}

const bcrypt = require('bcrypt');
const { PrismaClient, UserRole } = require('@prisma/client');
const { DEFAULT_ROLE_PERMISSIONS } = require('../dist/authorization/permissions.constants');

const prisma = new PrismaClient();

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

async function bootstrapRoles() {
  const roleNames = Object.keys(DEFAULT_ROLE_PERMISSIONS);

  for (const roleName of roleNames) {
    await prisma.role.upsert({
      where: { name: roleName },
      update: {},
      create: { name: roleName },
    });
  }

  const roles = await prisma.role.findMany({
    include: {
      rolePermissions: true,
    },
  });

  for (const role of roles) {
    if (role.rolePermissions.length > 0) {
      continue;
    }

    const permissionKeys = DEFAULT_ROLE_PERMISSIONS[role.name] ?? [];
    if (permissionKeys.length === 0) {
      continue;
    }

    await prisma.rolePermission.createMany({
      data: permissionKeys.map((permissionKey) => ({
        roleId: role.id,
        permissionKey,
      })),
      skipDuplicates: true,
    });
  }

  const adminRole = await prisma.role.findUnique({
    where: { name: 'ADMIN' },
    select: { id: true },
  });

  if (!adminRole) {
    throw new Error('ADMIN role could not be bootstrapped.');
  }

  return adminRole.id;
}

async function upsertAdmin(adminRoleId) {
  const email = requireEnv('ADMIN_EMAIL');
  const username = requireEnv('ADMIN_USERNAME');
  const password = requireEnv('ADMIN_PASSWORD');
  const firstName = process.env.ADMIN_FIRST_NAME || 'System';
  const lastName = process.env.ADMIN_LAST_NAME || 'Administrator';
  const fullName = `${firstName} ${lastName}`.trim();
  const saltRounds = Number(process.env.BCRYPT_SALT_ROUNDS || '10');
  const passwordHash = await bcrypt.hash(password, saltRounds);

  const conflictingUser = await prisma.user.findFirst({
    where: {
      OR: [{ email }, { username }],
    },
    select: {
      id: true,
      email: true,
      username: true,
    },
  });

  let userId;

  if (conflictingUser) {
    const updatedUser = await prisma.user.update({
      where: { id: conflictingUser.id },
      data: {
        firstName,
        lastName,
        fullName,
        email,
        username,
        role: UserRole.ADMIN,
        passwordHash,
      },
      select: {
        id: true,
      },
    });
    userId = updatedUser.id;
  } else {
    const createdUser = await prisma.user.create({
      data: {
        firstName,
        lastName,
        fullName,
        email,
        username,
        role: UserRole.ADMIN,
        passwordHash,
      },
      select: {
        id: true,
      },
    });
    userId = createdUser.id;
  }

  await prisma.userRoleAssignment.createMany({
    data: [
      {
        userId,
        roleId: adminRoleId,
      },
    ],
    skipDuplicates: true,
  });

  return userId;
}

async function main() {
  const adminRoleId = await bootstrapRoles();
  const userId = await upsertAdmin(adminRoleId);

  console.log(`Seeded admin user ${requireEnv('ADMIN_EMAIL')} (${userId}).`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
