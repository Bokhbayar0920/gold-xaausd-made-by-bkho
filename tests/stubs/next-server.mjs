// next/server for tests: the real NextRequest / NextResponse, but `after` (background work after a
// response) runs nothing outside a real request.
import real from "next/server.js";

export const { NextRequest, NextResponse, userAgent, userAgentFromString } = real;
export const after = () => {};
