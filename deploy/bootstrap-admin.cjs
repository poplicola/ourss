#!/usr/bin/env node
'use strict';
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');
const readline = require('node:readline');
const { Writable } = require('node:stream');
const db = new PrismaClient();
async function main() {
  if (!process.stdin.isTTY) throw new Error('Run interactively: ./deploy/ourss admin');
  if (await db.user.count()) throw new Error('Bootstrap is only allowed on an empty community. Use the admin UI for additional administrators.');
  let muted = false;
  const output = new Writable({ write(chunk, encoding, callback) { if (!muted) process.stdout.write(chunk, encoding); callback(); } });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
  const ask = (prompt) => new Promise(resolve => rl.question(prompt, resolve));
  try {
    const username = (await ask('Administrator username: ')).trim();
    const email = (await ask('Administrator email: ')).trim().toLowerCase();
    process.stdout.write('Password (at least 12 characters; hidden): ');
    muted = true;
    const password = await ask('');
    muted = false;
    process.stdout.write('\n');
    if (!/^[a-zA-Z0-9_-]{3,30}$/.test(username)) throw new Error('Username must contain 3–30 letters, digits, underscores or hyphens.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('A valid email address is required.');
    if (password.length < 12) throw new Error('Use a password of at least 12 characters.');
    const hash = await bcrypt.hash(password, 12);
    await db.$transaction(async tx => {
      if (await tx.user.count()) throw new Error('Community was initialized by another process.');
      await tx.user.create({ data: { username, email, password: hash, displayName: username, role: 'admin', isAdmin: true } });
    });
    console.log('Administrator created. Sign in and create invitations in the administration screen.');
  } finally { muted = false; rl.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db.$disconnect());
