import type { NextFunction, Request, Response } from "express"
import type { OpenCodeService } from "../opencode.js"
import type { DesktopProjectSource } from "../desktop-projects.js"
import type { ModelPinService } from "../model-pins.js"
import type { FavoritePromptService } from "../favorites.js"
import type { PinService } from "../pins.js"
import type { PushService } from "../push.js"
import type { OpenCodeConnection } from "../connection.js"
import type { EventHub } from "../sse/hub.js"
import type { UpdateService } from "../update.js"

export interface RouteContext {
  openCode: OpenCodeService
  desktopProjects: DesktopProjectSource
  pins: PinService
  modelPins: ModelPinService
  favorites: FavoritePromptService
  push: PushService
  connection: OpenCodeConnection
  hub: EventHub
  update: UpdateService
  pollLimiter: (request: Request, response: Response, next: NextFunction) => void
}
