import { requireSession } from "../../_actions/auth";
import { adminGetPostById } from "@/lib/db/queries/blog";
import { getDoctorOptions } from "@/lib/db/queries/doctors";
import { sql } from "@/lib/db/client";
import { adminGetPromotions } from "@/lib/db/queries/promotions";
import BlogPostForm from "./_form";
import { BLOG_HIDDEN_ON_PRODUCTION } from "@/lib/blog-visibility";

export default async function AdminBlogPostPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  await requireSession();
  const { id } = await params;
  const { saved } = await searchParams;
  const isNew = id === 'new';
  const post = isNew ? null : await adminGetPostById(id);
  const [categories, doctors, services, doctorOptions, promotions] = await Promise.all([
    sql`SELECT id, title_uk FROM blog_categories ORDER BY sort_order`,
    sql`SELECT id, name_uk FROM doctors ORDER BY sort_order`,
    sql`SELECT s.slug, s.title_uk, c.title_uk AS cat_title
        FROM services s JOIN service_categories c ON s.category_id = c.id
        ORDER BY c.sort_order, s.sort_order`,
    getDoctorOptions("uk"),
    adminGetPromotions(),
  ]);
  // Same rule the public query applies: published and not past its end date.
  const today = new Date().toISOString().slice(0, 10);
  const promotionOptions = promotions
    .filter((p) => p.id && p.title_uk)
    .map((p) => ({
      id: p.id!,
      label: p.title_uk,
      active: p.is_published && (!p.valid_until || p.valid_until >= today),
    }));
  return (
    <BlogPostForm
      post={post}
      categories={categories as any[]}
      doctors={doctors as any[]}
      doctorOptions={doctorOptions}
      services={services as any[]}
      promotions={promotionOptions}
      isNew={isNew}
      justSaved={saved === "1"}
      // Preview renders the public article, which is hidden on production until
      // the blog launches — so the link would be a dead end there.
      previewAvailable={!BLOG_HIDDEN_ON_PRODUCTION}
    />
  );
}
