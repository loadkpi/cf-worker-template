import { handleRequest, type WorkerEnv } from "./http";

export default {
	async fetch(request: Request, env: WorkerEnv): Promise<Response> {
		return handleRequest(request, env);
	},
};
