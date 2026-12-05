// Names for the API's models. They come from the generated `schema.d.ts`
// (`npm run gen:api`); never write API types by hand.
import type { components } from "./schema";

export type Schemas = components["schemas"];
export type Profile = Schemas["Profile"];
export type ProfileCreate = Schemas["ProfileCreate"];
export type Lesson = Schemas["Lesson"];
export type LessonDetail = Schemas["LessonDetail"];
export type ChatMessage = Schemas["ChatMessage"];
export type Mistake = Schemas["Mistake"];
export type VocabularyItem = Schemas["VocabularyItem"];
export type EnglishLevel = Schemas["EnglishLevel"];
export type LessonMode = Schemas["LessonMode"];
export type LessonSummary = Schemas["LessonSummary"];
export type Progress = Schemas["Progress"];
export type Account = Schemas["Account"];
export type AuthResponse = Schemas["AuthResponse"];
