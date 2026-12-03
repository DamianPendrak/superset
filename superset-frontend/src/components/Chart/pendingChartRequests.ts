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
 * How long a tracked request counts as open after it started, so a request
 * that never settles cannot keep its chart out of automatic refreshes.
 */
export const PENDING_CHART_REQUEST_EXPIRY_MS = 10 * 60 * 1000;

type PendingChartRequest = { startedAt: number };

/**
 * Synchronous chart-data requests keyed by chart, kept until the HTTP request
 * itself settles. A request that outlives the client timeout fails the chart,
 * but its query is still running on the server until the response arrives, so
 * automatic dashboard refreshes skip that chart until then.
 */
const pendingChartRequests = new Map<string | number, PendingChartRequest>();

export function trackPendingChartRequest(
  key: string | number,
  request: Promise<unknown>,
): void {
  const entry: PendingChartRequest = { startedAt: Date.now() };
  pendingChartRequests.set(key, entry);
  const clear = () => {
    if (pendingChartRequests.get(key) === entry) {
      pendingChartRequests.delete(key);
    }
  };
  request.then(clear, clear);
}

/**
 * Whether the chart has a tracked request that has neither settled nor
 * expired.
 */
export function hasPendingChartRequest(key: string | number): boolean {
  const entry = pendingChartRequests.get(key);
  if (!entry) {
    return false;
  }
  if (Date.now() - entry.startedAt >= PENDING_CHART_REQUEST_EXPIRY_MS) {
    pendingChartRequests.delete(key);
    return false;
  }
  return true;
}
