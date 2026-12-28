import { DurableObject } from "cloudflare:workers";
import { refreshPlaudTokenDirect, type RefreshResult } from "./plaud-oauth";

export class PlaudTokenLock extends DurableObject<Env> {
  private chain: Promise<unknown> = Promise.resolve();

  async refresh(
    connectionId: string,
    userId: string,
    force = false,
    failedAccessToken?: string,
  ): Promise<RefreshResult> {
    const next = this.chain.then(
      () => refreshPlaudTokenDirect(this.env, connectionId, userId, { force, failedAccessToken }),
      () => refreshPlaudTokenDirect(this.env, connectionId, userId, { force, failedAccessToken }),
    );
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}
