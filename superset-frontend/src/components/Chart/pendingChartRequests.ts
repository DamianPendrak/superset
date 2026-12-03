/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

/**
 * Synchronous chart-data requests keyed by chart, kept until the HTTP request
 * itself settles. A request that outlives the client timeout fails the chart,
 * but its query is still running on the server until the response arrives, so
 * the dashboard auto-refresh waits for it before starting the next cycle.
 */
const pendingChartRequests = new Map<string | number, Promise<void>>();

export function trackPendingChartRequest(
  key: string | number,
  request: Promise<unknown>,
): void {
  const settled = request.then(
    () => undefined,
    () => undefined,
  );
  pendingChartRequests.set(key, settled);
  settled.then(() => {
    if (pendingChartRequests.get(key) === settled) {
      pendingChartRequests.delete(key);
    }
  });
}

/**
 * Resolves once every tracked request of the given charts has settled, or
 * after `capMs`, whichever comes first.
 */
export function waitForPendingChartRequests(
  keys: (string | number)[],
  capMs: number,
): Promise<void> {
  const pending = keys.flatMap(key => {
    const request = pendingChartRequests.get(key);
    return request ? [request] : [];
  });
  if (pending.length === 0) {
    return Promise.resolve();
  }
  return new Promise(resolve => {
    const capTimer = setTimeout(resolve, capMs);
    Promise.all(pending).then(() => {
      clearTimeout(capTimer);
      resolve();
    });
  });
}
