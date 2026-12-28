import Seo from '@/components/seo/Seo'
import { faqJsonLd } from '@/components/seo/jsonLd'
import Hero from '@/components/sections/Hero'
import ServicesSection from '@/components/sections/ServicesSection'
import Testimonials from '@/components/sections/Testimonials'
import FaqSection from '@/components/sections/FaqSection'
import CtaSection from '@/components/sections/CtaSection'
import { faqs, finalCta } from '@/content/home'

export default function Home() {
  return (
    <>
      <Seo
        path="/"
        jsonLd={faqJsonLd(faqs.items)}
      />
      <Hero />
      <ServicesSection />
      <Testimonials />
      <FaqSection heading={faqs.heading} items={faqs.items} />
      <CtaSection heading={finalCta.heading} description={finalCta.description} />
    </>
  )
}
