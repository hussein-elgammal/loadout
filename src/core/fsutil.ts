import fs from 'node:fs'

export type Json = Record<string, unknown>

export const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
export const object = (value: unknown): Json => (isObject(value) ? value : {})

export function isDirectory(path: string): boolean {
  try { return fs.statSync(path).isDirectory() } catch { return false }
}

/**
 * Opens a file for reading, or throws if it is anything else. Reading a named pipe would wait for a writer forever,
 * so it is opened without waiting and checked before the first read.
 */
export function openRegular(file: string): number {
  const handle = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0))
  if (fs.fstatSync(handle).isFile()) return handle
  fs.closeSync(handle)
  throw new Error(`${file} is not a regular file.`)
}

export function readRegular(file: string): string {
  const handle = openRegular(file)
  try { return fs.readFileSync(handle, 'utf8') } finally { fs.closeSync(handle) }
}

/** A missing file returns undefined quietly. One that exists but cannot be read is reported through `problem`. */
export function readJson(path: string, problem?: (message: string) => void): Json | undefined {
  let text: string
  try {
    text = readRegular(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') problem?.('Could not read this file.')
    return undefined
  }
  try {
    const parsed: unknown = JSON.parse(text.replace(/^﻿/, ''))
    return isObject(parsed) ? parsed : undefined
  } catch {
    // The parser's own message can quote file contents, so it is not passed on.
    problem?.('This file is not valid JSON.')
    return undefined
  }
}
