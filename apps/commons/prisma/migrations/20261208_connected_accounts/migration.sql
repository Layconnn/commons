-- Sign up and sign in with Google and GitHub (Google and GitHub sign-in TDD).
-- Additive only: new enums, a new table, nullable columns and new enum values.

-- AlterEnum
ALTER TYPE "SecurityEventKind" ADD VALUE 'PROVIDER_CONNECTED';
ALTER TYPE "SecurityEventKind" ADD VALUE 'PROVIDER_DISCONNECTED';
ALTER TYPE "SecurityEventKind" ADD VALUE 'PASSWORD_ADDED';

-- CreateEnum
CREATE TYPE "OAuthProvider" AS ENUM ('GOOGLE', 'GITHUB');

-- CreateEnum
CREATE TYPE "SignInMethod" AS ENUM ('PASSWORD', 'GOOGLE', 'GITHUB');

-- AlterTable
ALTER TABLE "UserSession" ADD COLUMN "signInMethod" "SignInMethod";

-- AlterTable
ALTER TABLE "SecurityEvent" ADD COLUMN "method" "SignInMethod";

-- CreateTable
CREATE TABLE "OAuthAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "OAuthProvider" NOT NULL,
    "providerUserId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OAuthAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OAuthAccount_provider_providerUserId_key" ON "OAuthAccount"("provider", "providerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "OAuthAccount_userId_provider_key" ON "OAuthAccount"("userId", "provider");

-- AddForeignKey
ALTER TABLE "OAuthAccount" ADD CONSTRAINT "OAuthAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
