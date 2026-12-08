"use client";

import dynamic from "next/dynamic";

export const LazyNotFound = dynamic(() => import("./not-found-view").then((module) => module.NotFoundView));

export const LazyAppNotFound = dynamic(() => import("./app-not-found-view").then((module) => module.AppNotFoundView));
