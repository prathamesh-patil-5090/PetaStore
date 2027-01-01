const { config } = require("dotenv");
const { neon } = require("@neondatabase/serverless");

config({ path: ".env.local" });

async function main() {
  const sql = neon(process.env.DATABASE_URL);
  const media = await sql`
    select size_bytes, tg_message_id, thumb_msg_id, created_at
    from media_items
    order by created_at desc
  `;
  console.log(JSON.stringify(media, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
