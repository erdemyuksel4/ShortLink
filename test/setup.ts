import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";

declare global {
	namespace Cloudflare {
		interface Env {
			TEST_MIGRATIONS: D1Migration[];
			TEST_ADMIN_KEY: string;
		}
		// Types `exports.default` from "cloudflare:workers" as the Worker under test.
		interface GlobalProps {
			mainModule: typeof import("../src/index");
		}
	}
}

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
